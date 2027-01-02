// API checks for the admin panel's model management.
import { test, expect } from "@playwright/test";
import { MOCK_LLM_URL } from "../infra/config.js";
import { addToTrial, api, bearer, chat, loginApi, seededIds, sql } from "./helpers.js";

let admin, alice, ids;

test.beforeAll(async ({ request }) => {
  ids = seededIds();
  admin = await loginApi(request, "admin");
  alice = await loginApi(request, "alice");
});

const modelIdByName = async (request, name) => {
  const { models } = (await (await request.get(api("ai/allModels"), { headers: bearer(admin.token) })).json()).data;
  return models.find((m) => m.name === name)?.id;
};

test("model costs cannot be negative, and blank fields keep their value", async ({ request }) => {
  const id = await modelIdByName(request, "MockGemini");
  const headers = bearer(admin.token);

  const negative = await request.put(api(`ai/models/${id}`), { headers, data: { inputCostPer1MTokens: -5 } });
  expect(negative.status()).toBe(400);

  const [before] = await sql(`SELECT "outputCostPer1MTokens" AS c FROM "AiModel" WHERE id = $1`, [id]);
  const blank = await request.put(api(`ai/models/${id}`), { headers, data: { outputCostPer1MTokens: "" } });
  expect(blank.ok()).toBeTruthy();
  const [after] = await sql(`SELECT "outputCostPer1MTokens" AS c FROM "AiModel" WHERE id = $1`, [id]);
  expect(after.c).toBe(before.c);
});

test("a new model can be created disabled", async ({ request }) => {
  const res = await request.post(api("ai/models"), {
    headers: bearer(admin.token),
    data: { name: "MockOff", model: "mock-off", key: "sk-mock-off-0000", isAvailable: false },
  });
  expect(res.status()).toBe(201);
  expect((await res.json()).data.isAvailable).toBe(false);

  const del = await request.delete(api(`ai/models/${await modelIdByName(request, "MockOff")}`), {
    headers: bearer(admin.token),
  });
  expect((await del.json()).message).toBe("AI model deleted successfully");
});

test("deleting a model with billing history disables it and keeps the history", async ({ request }) => {
  const created = await request.post(api("ai/models"), {
    headers: bearer(admin.token),
    data: { name: "MockTemp", model: "mock-temp", key: "sk-mock-temp-1111", url: MOCK_LLM_URL, inputCostPer1MTokens: 1 },
  });
  expect(created.status()).toBe(201);
  const id = await modelIdByName(request, "MockTemp");
  await addToTrial(id);

  expect((await chat(request, alice.token, ids.alice, "use temp", { models: ["MockTemp"] })).ok()).toBeTruthy();
  const [{ n: usageBefore }] = await sql(`SELECT COUNT(*)::int AS n FROM "ModelUsageRecord" WHERE "aiModelId" = $1`, [id]);
  expect(usageBefore).toBeGreaterThan(0);

  const del = await request.delete(api(`ai/models/${id}`), { headers: bearer(admin.token) });
  expect((await del.json()).data.disabled).toBe(true);

  const [row] = await sql(`SELECT "isAvailable" FROM "AiModel" WHERE id = $1`, [id]);
  expect(row.isAvailable).toBe(false);
  const [{ n: usageAfter }] = await sql(`SELECT COUNT(*)::int AS n FROM "ModelUsageRecord" WHERE "aiModelId" = $1`, [id]);
  expect(usageAfter).toBe(usageBefore);
});

test("the dashboard returns totals for users, answers, revenue and models", async ({ request }) => {
  const res = await request.get(api("admin/dashboard"), { headers: bearer(admin.token) });
  expect(res.ok()).toBeTruthy();
  const data = (await res.json()).data;
  expect(data.users.total).toBeGreaterThan(0);
  expect(data.answers.total).toBeGreaterThan(0);
  expect(Array.isArray(data.perModel)).toBeTruthy();
  expect(data.models.total).toBeGreaterThan(0);

  const asUser = await request.get(api("admin/dashboard"), { headers: bearer(alice.token) });
  expect(asUser.status()).toBe(403);
});

test("an admin can add and remove a user's credits, never below zero", async ({ request }) => {
  const headers = bearer(admin.token);
  const [{ totalTokens: start }] = await sql(`SELECT "totalTokens" FROM "User" WHERE id = $1`, [ids.bob]);

  const add = await request.put(api(`admin/user/${ids.bob}/credits`), { headers, data: { amount: 250 } });
  expect((await add.json()).data.totalTokens).toBeCloseTo(start + 250, 6);

  const drain = await request.put(api(`admin/user/${ids.bob}/credits`), { headers, data: { amount: -1e8 } });
  expect((await drain.json()).data.totalTokens).toBe(0);

  await sql(`UPDATE "User" SET "totalTokens" = $2 WHERE id = $1`, [ids.bob, start]);
});

test("a banned user is locked out until unbanned", async ({ request }) => {
  const headers = bearer(admin.token);
  const bob = await loginApi(request, "bob");

  expect((await request.put(api(`admin/user/${ids.bob}/ban`), { headers, data: { banned: true } })).ok()).toBeTruthy();
  try {
    const blocked = await request.get(api(`ai/models?userId=${ids.bob}`), { headers: bearer(bob.token) });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).banned).toBe(true);

    const login = await request.post(api("auth/login"), {
      data: { email: "bob@e2e.test", password: "Password123!" },
    });
    expect(login.status()).toBe(403);
  } finally {
    await request.put(api(`admin/user/${ids.bob}/ban`), { headers, data: { banned: false } });
  }
  expect((await request.get(api(`ai/models?userId=${ids.bob}`), { headers: bearer(bob.token) })).ok()).toBeTruthy();
});

test("plans accept decimal prices and blank fields keep their value", async ({ request }) => {
  const headers = bearer(admin.token);
  const [plan] = await sql(`INSERT INTO "Subscription" (name, description, tokens, "planType", "priceMonthly", "updatedAt")
    VALUES ('Decimal Plan', 'test', 100, 'STANDARD', 5, now()) RETURNING id`);

  const res = await request.put(api(`subscriptions/${plan.id}`), {
    headers,
    data: { priceMonthly: 9.99, durationDays: "", tokens: null },
  });
  expect(res.ok()).toBeTruthy();
  const [row] = await sql(`SELECT "priceMonthly", tokens FROM "Subscription" WHERE id = $1`, [plan.id]);
  expect(row.priceMonthly).toBeCloseTo(9.99, 6);
  expect(row.tokens).toBe(100);

  // Nobody ever had it, so it is really deleted
  const del = await request.delete(api(`subscriptions/${plan.id}`), { headers });
  expect((await del.json()).hidden).toBeFalsy();
});

test("manual plan assignment adds credits, records a transaction and can repeat", async ({ request }) => {
  const headers = bearer(admin.token);
  const [plan] = await sql(`INSERT INTO "Subscription" (name, description, tokens, "planType", "durationDays", "updatedAt")
    VALUES ('Gift Plan', 'test', 300, 'STANDARD', 30, now()) RETURNING id`);
  // A user of its own, so other specs' users keep their plans
  const [gift] = await sql(`INSERT INTO "User" (name, email, password, "emailVerified", "totalTokens", "updatedAt")
    VALUES ('Gift User', 'gift@e2e.test', 'x', true, 40, now()) RETURNING id`);
  const giftId = gift.id;
  const start = 40;

  const assign = () =>
    request.post(api("subscriptions/assign-sub"), { headers, data: { userId: giftId, subscriptionId: plan.id } });

  expect((await assign()).ok()).toBeTruthy();
  const [{ totalTokens: after }] = await sql(`SELECT "totalTokens" FROM "User" WHERE id = $1`, [giftId]);
  expect(after).toBeCloseTo(start + 300, 6);
  const tx = await sql(`SELECT status, amount FROM "Transaction" WHERE "userId" = $1 AND "subscriptionName" = 'Gift Plan'`, [giftId]);
  expect(tx).toEqual([{ status: "manual", amount: 0 }]);

  // Still active: refused
  expect((await assign()).status()).toBe(400);

  // Expired: can be assigned again. The plan's credits are replaced, the 40
  // that did not come from a plan stay.
  await sql(`UPDATE "UserSubscription" SET active = false WHERE "userId" = $1 AND "subscriptionId" = $2`, [giftId, plan.id]);
  expect((await assign()).ok()).toBeTruthy();
  const [{ totalTokens: again }] = await sql(`SELECT "totalTokens" FROM "User" WHERE id = $1`, [giftId]);
  expect(again).toBeCloseTo(start + 300, 6);

  // A plan someone had is hidden, not deleted
  const del = await request.delete(api(`subscriptions/${plan.id}`), { headers });
  expect((await del.json()).hidden).toBe(true);
  const [still] = await sql(`SELECT "isVisible" FROM "Subscription" WHERE id = $1`, [plan.id]);
  expect(still.isVisible).toBe(false);

});

test("deleting a user removes them for good, so the email can sign up again", async ({ request }) => {
  const email = "gone@e2e.test";
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
  const signUp = () =>
    request.post(api("auth/register"), { data: { name: "Gone User", email, password: "GonePass123!" } });
  const first = await signUp();
  expect(first.status()).toBe(201);
  const { userId } = await first.json();
  const [{ id: convId }] = await sql(
    `INSERT INTO "Conversation" ("userId", title, "updatedAt") VALUES ($1, 'to be removed', now()) RETURNING id`,
    [userId]
  );

  const del = await request.delete(api(`admin/user/${userId}`), { headers: bearer(admin.token) });
  expect(del.ok()).toBeTruthy();
  expect(await sql(`SELECT id FROM "User" WHERE id = $1`, [userId])).toHaveLength(0);
  expect(await sql(`SELECT id FROM "Conversation" WHERE id = $1`, [convId])).toHaveLength(0);

  // The same email is free again
  const again = await signUp();
  expect(again.status()).toBe(201);
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
});

test("a user with a paid Stripe plan running can't be deleted", async ({ request }) => {
  const [paid] = await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "updatedAt")
     VALUES ('Paying User', 'paying@e2e.test', '', true, now()) RETURNING id`
  );
  const [{ id: planId }] = await sql(`SELECT id FROM "Subscription" WHERE "isTrialPlan" = false LIMIT 1`);
  await sql(
    `INSERT INTO "UserSubscription" ("userId", "subscriptionId", active, "stripeSubscriptionId", "stripeSubscriptionStatus", "updatedAt")
     VALUES ($1, $2, true, 'sub_e2e_running', 'active', now())`,
    [paid.id, planId]
  );
  try {
    const del = await request.delete(api(`admin/user/${paid.id}`), { headers: bearer(admin.token) });
    expect(del.status()).toBe(409);
    expect((await del.json()).message).toContain("Stripe");
    expect(await sql(`SELECT id FROM "User" WHERE id = $1`, [paid.id])).toHaveLength(1);
  } finally {
    await sql(`DELETE FROM "User" WHERE id = $1`, [paid.id]);
  }
});
