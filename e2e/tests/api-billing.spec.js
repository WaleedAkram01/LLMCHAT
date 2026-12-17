// Billing: charges come from provider-reported usage, are atomic, and never
// push a balance below zero.
import { test, expect } from "@playwright/test";
import {
  api,
  bearer,
  balanceOf,
  clearMockRequests,
  loginApi,
  mockRequests,
  seededIds,
  sql,
} from "./helpers.js";

let carol, ids;

const usageFor = (chatId) =>
  sql(
    `SELECT u."inputTokens", u."outputTokens", u."tokensCharged", m.name
       FROM "ModelUsageRecord" u JOIN "AiModel" m ON m.id = u."aiModelId"
      WHERE u."chatId" = $1`,
    [chatId]
  );

const send = (request, content, extra = {}) =>
  request.post(api("ai/chat"), {
    headers: bearer(carol.token),
    data: { content, models: ["MockGPT"], userId: ids.carol, ...extra },
  });

test.beforeAll(async ({ request }) => {
  ids = seededIds();
  carol = await loginApi(request, "carol");
});

test("charges are based on the provider's real token usage", async ({ request }) => {
  const before = await balanceOf(ids.carol);
  await clearMockRequests();

  const res = await send(request, "How many provinces does Pakistan have?");
  expect(res.ok()).toBeTruthy();
  const { chatId } = (await res.json()).data;

  const [call] = await mockRequests();
  const lastUser = call.messages.filter((m) => m.role === "user").at(-1);
  const expectedInput = Math.ceil(lastUser.content.replace(/\s+/g, " ").trim().length / 4);

  const [record] = await usageFor(chatId);
  expect(record.name).toBe("MockGPT");
  expect(record.inputTokens).toBe(expectedInput);
  expect(record.inputTokens).not.toBe(200); // the old hard-coded guess
  expect(record.outputTokens).not.toBe(500);

  const after = await balanceOf(ids.carol);
  expect(before - after).toBeCloseTo(Number(record.tokensCharged), 6);
});

test("a failing model is neither merged nor charged", async ({ request }) => {
  await clearMockRequests();
  const res = await send(request, "Name a river in Punjab", {
    models: ["MockGPT", "MockClaude", "MockBroken"],
    mergeResponse: true,
  });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.data.responses[0].name).toBe("Merged Response");

  // The merge prompt reached the merger (MockGPT, configured from the DB)
  const mergeCall = (await mockRequests()).find((r) =>
    JSON.stringify(r.messages).includes("Original User Prompt")
  );
  expect(mergeCall).toBeTruthy();
  expect(mergeCall.model).toBe("mock-gpt");
  const mergePrompt = JSON.stringify(mergeCall.messages);
  expect(mergePrompt).toContain("Model: MockGPT");
  expect(mergePrompt).toContain("Model: MockClaude");
  expect(mergePrompt).not.toContain("Model: MockBroken");

  const charged = (await usageFor(body.data.chatId)).map((r) => r.name);
  expect(charged).not.toContain("MockBroken");
  // Two model answers + one merge call
  expect(charged.sort()).toEqual(["MockClaude", "MockGPT", "MockGPT"]);
});

test("concurrent expensive requests never push the balance below zero", async ({ request }) => {
  await sql(`UPDATE "User" SET "totalTokens" = 500 WHERE id = $1`, [ids.carol]);

  // Each call reports 1M input tokens: about 200 credits, so 10 calls owe
  // about 2000 credits against a balance of 500.
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => send(request, `BIGUSAGE request ${i}`))
  );
  const chatIds = [];
  for (const r of results) {
    if (r.ok()) chatIds.push((await r.json()).data.chatId);
  }
  expect(chatIds.length).toBeGreaterThan(0);

  const balance = await balanceOf(ids.carol);
  expect(balance).toBeGreaterThanOrEqual(0);

  const rows = await sql(
    `SELECT COALESCE(SUM("tokensCharged"), 0) AS total FROM "ModelUsageRecord" WHERE "chatId" = ANY($1)`,
    [chatIds]
  );
  // Everything taken is accounted for, and never more than the user had
  expect(Number(rows[0].total)).toBeCloseTo(500 - balance, 6);
  expect(Number(rows[0].total)).toBeLessThanOrEqual(500 + 1e-6);
});

test("an empty balance is refused before calling any model", async ({ request }) => {
  await sql(`UPDATE "User" SET "totalTokens" = 0 WHERE id = $1`, [ids.carol]);
  await clearMockRequests();
  const res = await send(request, "Should not be answered");
  expect(res.status()).toBe(402);
  expect(await mockRequests()).toHaveLength(0);
});
