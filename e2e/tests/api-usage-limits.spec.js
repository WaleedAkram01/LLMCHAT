// Cost limits: what each model is sent, answer length, the balance check and
// the guest total. These keep a plan's real AI cost under its price.
import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { api, chat, clearMockRequests, mockRequests, sql } from "./helpers.js";

// Its own user on the trial plan, so other tests' plan changes don't matter
const EMAIL = "limits@e2e.test";
const PASSWORD = "LimitsPass123!";
let dave, ids;

test.beforeAll(async ({ request }) => {
  await sql(`DELETE FROM "User" WHERE email = $1`, [EMAIL]);
  const [u] = await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "totalTokens", "updatedAt")
     VALUES ('Limits User', $1, $2, true, 1000, now()) RETURNING id`,
    [EMAIL, await bcrypt.hash(PASSWORD, 10)],
  );
  const [{ id: trialId }] = await sql(
    `SELECT id FROM "Subscription" WHERE "isTrialPlan" = true LIMIT 1`,
  );
  await sql(
    `INSERT INTO "UserSubscription" ("userId", "subscriptionId", active, "renewalType", "expiresAt", "updatedAt")
     VALUES ($1, $2, true, 'MONTHLY', now() + interval '7 days', now())`,
    [u.id, trialId],
  );
  const res = await request.post(api("auth/login"), {
    data: { email: EMAIL, password: PASSWORD },
  });
  expect(res.ok()).toBeTruthy();
  dave = { token: (await res.json()).token };
  ids = { dave: u.id };
});

const callsTo = async (model) =>
  (await mockRequests()).filter((c) => c.model === model);

test("each model gets the prompts and its own earlier answers only", async ({
  request,
}) => {
  const first = await chat(
    request,
    dave.token,
    ids.dave,
    "first question about rivers",
    {
      models: ["MockGPT", "MockClaude"],
    },
  );
  expect(first.ok()).toBeTruthy();
  const { conversationId } = (await first.json()).data;

  await clearMockRequests();
  const second = await chat(request, dave.token, ids.dave, "and a follow-up", {
    models: ["MockGPT"],
    conversationId,
  });
  expect(second.ok()).toBeTruthy();

  const [call] = await callsTo("mock-gpt");
  const sent = JSON.stringify(call.messages);
  expect(sent).toContain("first question about rivers");
  expect(sent).toContain("[mock-gpt]"); // its own earlier answer
  expect(sent).not.toContain("[mock-claude]"); // not the other model's answer
});

test("every call has an answer length limit", async ({ request }) => {
  await clearMockRequests();
  const res = await chat(request, dave.token, ids.dave, "limit check");
  expect(res.ok()).toBeTruthy();
  const [call] = await callsTo("mock-gpt");
  expect(call.max_tokens).toBe(4096);
});

test("a long history is cut to the newest part", async ({ request }) => {
  const first = await chat(
    request,
    dave.token,
    ids.dave,
    "OLDEST prompt in this chat",
  );
  expect(first.ok()).toBeTruthy();
  const { conversationId, chatId } = (await first.json()).data;

  // A very long earlier answer, like a pasted document (about 50,000 tokens)
  await sql(
    `UPDATE "Message" SET content = $2 WHERE "chatId" = $1 AND role = 'assistant'`,
    [chatId, "LONGANSWER ".repeat(18000)],
  );
  const next = await chat(request, dave.token, ids.dave, "short follow-up", {
    conversationId,
  });
  expect(next.ok()).toBeTruthy();

  await clearMockRequests();
  const last = await chat(
    request,
    dave.token,
    ids.dave,
    "the newest question",
    { conversationId },
  );
  expect(last.ok()).toBeTruthy();
  const [call] = await callsTo("mock-gpt");
  const sent = JSON.stringify(call.messages);
  expect(sent).toContain("the newest question");
  expect(sent).toContain("short follow-up");
  expect(sent).not.toContain("OLDEST prompt");
  // About 3,000 tokens of history at most (4 characters per token)
  expect(sent.length).toBeLessThan(3000 * 4 + 5000);
});

test("the balance check expects a full-length answer", async ({ request }) => {
  // A full answer on MockGPT costs 4096 / 1M × $2 × margin 2 × 100 ≈ 1.6 credits
  await sql(`UPDATE "User" SET "totalTokens" = 1 WHERE id = $1`, [ids.dave]);
  try {
    await clearMockRequests();
    const refused = await chat(
      request,
      dave.token,
      ids.dave,
      "can I still ask?",
    );
    expect(refused.status()).toBe(402);
    expect(await mockRequests()).toHaveLength(0);

    await sql(`UPDATE "User" SET "totalTokens" = 5 WHERE id = $1`, [ids.dave]);
    const allowed = await chat(request, dave.token, ids.dave, "and now?");
    expect(allowed.ok()).toBeTruthy();
  } finally {
    await sql(`UPDATE "User" SET "totalTokens" = 1000 WHERE id = $1`, [
      ids.dave,
    ]);
  }
});

test("guests stop when all guests together reach the daily total", async ({
  request,
}) => {
  await sql(`DELETE FROM "GuestUsage"`);
  const day = new Date().toISOString().slice(0, 10);
  await sql(
    `INSERT INTO "GuestUsage" ("guestId", ip, day, count, "updatedAt") VALUES ('many-others', '203.0.113.9', $1, 500, NOW())`,
    [day],
  );
  try {
    const session = await request.post(api("guest/session"));
    const { token } = (await session.json()).data;
    await clearMockRequests();
    const res = await request.post(api("guest/chat"), {
      headers: { "X-Guest-Token": token },
      data: { content: "hello", models: ["MockGPT"] },
    });
    expect(res.status()).toBe(429);
    expect((await res.json()).limitReached).toBe(true);
    expect(await mockRequests()).toHaveLength(0);
  } finally {
    await sql(`DELETE FROM "GuestUsage"`);
  }
});
