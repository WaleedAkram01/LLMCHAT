// Plan rules are enforced by the API, not only by the UI.
import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { api, bearer, chat, sql } from "./helpers.js";

const PASSWORD = "PlanPass123!";

// A fresh user with credits; `plans` is a list of { planId, expiresAt }
async function makeUser(request, email, plans = []) {
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
  const [u] = await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "totalTokens", "updatedAt")
     VALUES ('Plan User', $1, $2, true, 100000, now()) RETURNING id`,
    [email, await bcrypt.hash(PASSWORD, 10)]
  );
  for (const p of plans) {
    await sql(
      `INSERT INTO "UserSubscription" ("userId", "subscriptionId", active, "renewalType", "expiresAt", "updatedAt")
       VALUES ($1, $2, true, 'MONTHLY', $3, now())`,
      [u.id, p.planId, p.expiresAt]
    );
  }
  const res = await request.post(api("auth/login"), { data: { email, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
  return { id: u.id, token: (await res.json()).token };
}

const inDays = (n) => new Date(Date.now() + n * 24 * 3600 * 1000);
const modelNames = async (request, token) =>
  ((await (await request.get(api("ai/models"), { headers: bearer(token) })).json()).data?.models ?? []).map(
    (m) => m.name
  );

let basicPlanId, trialPlanId;

test.beforeAll(async () => {
  const [{ id: trialId }] = await sql(`SELECT id FROM "Subscription" WHERE "isTrialPlan" = true LIMIT 1`);
  trialPlanId = trialId;
  await sql(`DELETE FROM "Subscription" WHERE name = 'E2E Basic'`);
  const [basic] = await sql(
    `INSERT INTO "Subscription" (name, description, tokens, "planType", "priceMonthly", "renewalType", "updatedAt")
     VALUES ('E2E Basic', 'Only MockGPT', 1000, 'BASIC', 5, 'MONTHLY', now()) RETURNING id`
  );
  basicPlanId = basic.id;
  await sql(
    `INSERT INTO "SubscriptionAiModel" ("subscriptionId", "aiModelId")
     SELECT $1, id FROM "AiModel" WHERE name = 'MockGPT'`,
    [basicPlanId]
  );
});

test("a user without a plan cannot chat, even with credits", async ({ request }) => {
  const u = await makeUser(request, "noplan@e2e.test");
  // The first login hands out the trial; take it away again
  await sql(`UPDATE "UserSubscription" SET active = false WHERE "userId" = $1`, [u.id]);
  const res = await chat(request, u.token, u.id, "hello", { models: ["MockGPT"] });
  expect(res.status()).toBe(403);
  const body = await res.json();
  expect(body.noPlan).toBe(true);
  expect(body.message).toMatch(/plan/i);
  expect(await modelNames(request, u.token)).toEqual([]);
});

test("an expired plan cannot chat", async ({ request }) => {
  const u = await makeUser(request, "expired@e2e.test", [{ planId: trialPlanId, expiresAt: inDays(-1) }]);
  const res = await chat(request, u.token, u.id, "hello", { models: ["MockGPT"] });
  expect(res.status()).toBe(403);
  expect((await res.json()).noPlan).toBe(true);
});

test("a BASIC plan only allows its own models", async ({ request }) => {
  const u = await makeUser(request, "basic@e2e.test", [{ planId: basicPlanId, expiresAt: inDays(30) }]);
  expect(await modelNames(request, u.token)).toEqual(["MockGPT"]);

  const blocked = await chat(request, u.token, u.id, "hello", { models: ["MockGPT", "MockClaude"] });
  expect(blocked.status()).toBe(403);
  const body = await blocked.json();
  expect(body.notInPlan).toEqual(["MockClaude"]);
  expect(body.message).toContain("E2E Basic");

  const ok = await chat(request, u.token, u.id, "hello", { models: ["MockGPT"] });
  expect(ok.ok()).toBeTruthy();
});

test("a paid plan wins over the trial when the user has both", async ({ request }) => {
  const u = await makeUser(request, "both@e2e.test", [
    { planId: trialPlanId, expiresAt: inDays(5) },
    { planId: basicPlanId, expiresAt: inDays(30) },
  ]);
  expect(await modelNames(request, u.token)).toEqual(["MockGPT"]);
});

test("a plan of any type is limited to its linked models", async ({ request }) => {
  await sql(`DELETE FROM "Subscription" WHERE name = 'E2E Linked Standard'`);
  const [plan] = await sql(
    `INSERT INTO "Subscription" (name, description, tokens, "planType", "priceMonthly", "renewalType", "updatedAt")
     VALUES ('E2E Linked Standard', 'Two models', 1000, 'STANDARD', 9, 'MONTHLY', now()) RETURNING id`
  );
  await sql(
    `INSERT INTO "SubscriptionAiModel" ("subscriptionId", "aiModelId")
     SELECT $1, id FROM "AiModel" WHERE name IN ('MockGPT', 'MockClaude')`,
    [plan.id]
  );
  const u = await makeUser(request, "linkedstd@e2e.test", [{ planId: plan.id, expiresAt: inDays(30) }]);
  expect((await modelNames(request, u.token)).sort()).toEqual(["MockClaude", "MockGPT"]);
  expect((await chat(request, u.token, u.id, "hi", { models: ["MockGemini"] })).status()).toBe(403);
});

test("a BASIC plan with no linked models allows every enabled model", async ({ request }) => {
  const [empty] = await sql(
    `INSERT INTO "Subscription" (name, description, tokens, "planType", "priceMonthly", "renewalType", "updatedAt")
     VALUES ('E2E Empty Basic', 'No models linked', 1000, 'BASIC', 5, 'MONTHLY', now()) RETURNING id`
  );
  const u = await makeUser(request, "emptybasic@e2e.test", [{ planId: empty.id, expiresAt: inDays(30) }]);
  const names = await modelNames(request, u.token);
  expect(names).toContain("MockGPT");
  expect(names).toContain("MockClaude");
});
