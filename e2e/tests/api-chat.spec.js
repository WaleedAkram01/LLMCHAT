// API checks for chat behaviour that the demo depends on.
import { test, expect } from "@playwright/test";
import { api, bearer, chat, clearMockRequests, loginApi, mockRequests, seededIds, sql } from "./helpers.js";

let alice, admin, ids;

test.beforeAll(async ({ request }) => {
  ids = seededIds();
  alice = await loginApi(request, "alice");
  admin = await loginApi(request, "admin");
});

const setAvailable = (name, on) =>
  sql(`UPDATE "AiModel" SET "isAvailable" = $2 WHERE name = $1`, [name, on]);

test("a long conversation returns every exchange, not just the first 10", async ({ request }) => {
  const first = await chat(request, alice.token, ids.alice, "long chat message 1");
  expect(first.ok()).toBeTruthy();
  const { conversationId } = (await first.json()).data;

  for (let i = 2; i <= 12; i++) {
    const res = await chat(request, alice.token, ids.alice, `long chat message ${i}`, { conversationId });
    expect(res.ok()).toBeTruthy();
  }

  const res = await request.get(api(`conversation/${conversationId}`), { headers: bearer(alice.token) });
  expect(res.ok()).toBeTruthy();
  const text = await res.text();
  for (let i = 1; i <= 12; i++) expect(text).toContain(`long chat message ${i}"`);
});

test("a failing model shows a saved error card that is not sent to models later", async ({ request }) => {
  const res = await chat(request, alice.token, ids.alice, "card check one", {
    models: ["MockGPT", "MockBroken"],
  });
  expect(res.ok()).toBeTruthy();
  const { responses, conversationId } = (await res.json()).data;
  const broken = responses.find((r) => r.name === "MockBroken");
  expect(broken.error).toBe(true);
  expect(broken.response).toContain("MockBroken could not answer");
  expect(broken.response).not.toContain("mock provider failure"); // raw provider text stays in the log

  const conv = await request.get(api(`conversation/${conversationId}`), { headers: bearer(alice.token) });
  const chats = (await conv.json()).data.chats;
  const saved = chats.flatMap((c) => c.responses || []).find((r) => r.name === "MockBroken");
  expect(saved?.isError).toBe(true);

  await clearMockRequests();
  const next = await chat(request, alice.token, ids.alice, "card check two", { conversationId });
  expect(next.ok()).toBeTruthy();
  const sent = JSON.stringify(await mockRequests());
  expect(sent).toContain("card check one");
  expect(sent).not.toContain("could not answer");
});

test("think mode thinks with the selected model's own row and is priced by it", async ({ request }) => {
  await clearMockRequests();
  const res = await chat(request, alice.token, ids.alice, "think about rivers", {
    models: ["MockClaude"],
    thinkEnabled: true,
  });
  expect(res.ok()).toBeTruthy();
  // One thinking call plus one answer call, both on the selected model
  const calls = await mockRequests();
  expect(calls).toHaveLength(2);
  expect(calls.every((c) => c.model === "mock-claude")).toBeTruthy();

  const { chatId } = (await res.json()).data;
  const charged = await sql(
    `SELECT m.name FROM "ModelUsageRecord" u JOIN "AiModel" m ON m.id = u."aiModelId" WHERE u."chatId" = $1`,
    [chatId]
  );
  expect(charged.map((r) => r.name)).toEqual(["MockClaude", "MockClaude"]);
});

test("think mode refuses before calling any model when the balance is too low", async ({ request }) => {
  const [{ totalTokens }] = await sql(`SELECT "totalTokens" FROM "User" WHERE id = $1`, [ids.alice]);
  await sql(`UPDATE "User" SET "totalTokens" = 0.000001 WHERE id = $1`, [ids.alice]);
  try {
    await clearMockRequests();
    const res = await chat(request, alice.token, ids.alice, "think but broke", {
      models: ["MockGPT"],
      thinkEnabled: true,
    });
    expect(res.status()).toBe(402);
    expect(await mockRequests()).toHaveLength(0);
  } finally {
    await sql(`UPDATE "User" SET "totalTokens" = $2 WHERE id = $1`, [ids.alice, totalTokens]);
  }
});

test("a disabled merger model is replaced by an enabled one", async ({ request }) => {
  await setAvailable("MockGPT", false);
  try {
    await clearMockRequests();
    const res = await chat(request, alice.token, ids.alice, "merge without gpt", {
      models: ["MockClaude", "MockGemini"],
      mergeResponse: true,
    });
    expect(res.ok()).toBeTruthy();
    const calls = await mockRequests();
    expect(calls.some((c) => c.model === "mock-gpt")).toBeFalsy();
    const mergeCall = calls.find((c) => JSON.stringify(c.messages).includes("Original User Prompt"));
    expect(mergeCall).toBeTruthy();
  } finally {
    await setAvailable("MockGPT", true);
  }
});

test("admin can test a model's key without charging anyone", async ({ request }) => {
  const { models } = (await (await request.get(api("ai/allModels"), { headers: bearer(admin.token) })).json()).data;
  const byName = Object.fromEntries(models.map((m) => [m.name, m.id]));

  const good = await request.post(api(`ai/models/${byName.MockGPT}/test`), { headers: bearer(admin.token) });
  expect((await good.json()).data.ok).toBe(true);

  const bad = await request.post(api(`ai/models/${byName.MockBroken}/test`), { headers: bearer(admin.token) });
  const badData = (await bad.json()).data;
  expect(badData.ok).toBe(false);
  expect(badData.reason).toBeTruthy();

  const asUser = await request.post(api(`ai/models/${byName.MockGPT}/test`), { headers: bearer(alice.token) });
  expect(asUser.status()).toBe(403);
});

test("editing a prompt replaces it once, marks it edited and drops later exchanges", async ({ request }) => {
  const first = await chat(request, alice.token, ids.alice, "edit me original", {
    models: ["MockGPT", "MockClaude"],
  });
  const { conversationId } = (await first.json()).data;
  await chat(request, alice.token, ids.alice, "a later question", { conversationId });

  const [orig] = await sql(
    `SELECT m.id FROM "Message" m JOIN "Chat" c ON c.id = m."chatId"
     WHERE c."conversationId" = $1 AND m.content = 'edit me original'`,
    [conversationId]
  );

  await clearMockRequests();
  const edit = await chat(request, alice.token, ids.alice, "edit me changed", {
    conversationId,
    isEditMode: true,
    editMessageId: orig.id,
    models: ["MockGPT", "MockClaude"],
  });
  expect(edit.ok()).toBeTruthy();
  const sent = JSON.stringify(await mockRequests());
  expect(sent).not.toContain("a later question"); // history stops at the edited prompt

  const conv = (await (await request.get(api(`conversation/${conversationId}`), { headers: bearer(alice.token) })).json()).data;
  const userMessages = conv.chats.flatMap((c) => c.messages.filter((m) => m.role === "user"));
  expect(userMessages.map((m) => m.content)).toEqual(["edit me changed"]);
  expect(userMessages[0].isEdited).toBe(true);
  const answers = conv.chats.flatMap((c) => c.responses || []).map((r) => r.name).sort();
  expect(answers).toEqual(["MockClaude", "MockGPT"]);
});

test("asking to merge when only one model answers says the merge was skipped", async ({ request }) => {
  const res = await chat(request, alice.token, ids.alice, "merge with one good", {
    models: ["MockGPT", "MockBroken"],
    mergeResponse: true,
  });
  expect(res.ok()).toBeTruthy();
  const data = (await res.json()).data;
  expect(data.mergeSkipped).toBe(true);
  expect(data.responses.find((r) => r.name === "MockGPT").error).toBeFalsy();
});

test("web search is honest about models that cannot search", async ({ request }) => {
  const list = await request.get(api(`ai/models?userId=${ids.alice}`), { headers: bearer(alice.token) });
  const { models } = (await list.json()).data;
  expect(models.find((m) => m.name === "MockGPT").supportsWebSearch).toBe(false);

  const res = await chat(request, alice.token, ids.alice, "latest news please", {
    models: ["MockGPT"],
    webSearchEnabled: true,
  });
  expect(res.ok()).toBeTruthy();
  const answer = (await res.json()).data.responses[0].response;
  expect(answer).toContain("MockGPT can't search the web");
  expect(answer).not.toContain("based on web search results");
});

test("a conversation can be renamed and deleted, and its billing history stays", async ({ request }) => {
  const first = await chat(request, alice.token, ids.alice, "delete me later");
  expect(first.ok()).toBeTruthy();
  const { conversationId } = (await first.json()).data;

  const before = await sql(`SELECT u.id FROM "ModelUsageRecord" u JOIN "Chat" c ON c.id = u."chatId" WHERE c."conversationId" = $1`, [conversationId]);
  expect(before.length).toBeGreaterThan(0);
  const usageIds = before.map((r) => r.id);

  const rename = await request.put(api(`conversation/${conversationId}`), {
    headers: bearer(alice.token),
    data: { title: "Renamed chat" },
  });
  expect(rename.ok()).toBeTruthy();
  const [{ title }] = await sql(`SELECT title FROM "Conversation" WHERE id = $1`, [conversationId]);
  expect(title).toBe("Renamed chat");

  // Another user cannot delete it
  const bob = await loginApi(request, "bob");
  const stranger = await request.delete(api(`conversation/${conversationId}`), { headers: bearer(bob.token) });
  expect(stranger.ok()).toBeFalsy();

  const del = await request.delete(api(`conversation/${conversationId}`), { headers: bearer(alice.token) });
  expect(del.ok()).toBeTruthy();
  expect(await sql(`SELECT id FROM "Conversation" WHERE id = $1`, [conversationId])).toHaveLength(0);

  // The charges are still on record, still tied to Alice
  const after = await sql(`SELECT id, "chatId", "userId" FROM "ModelUsageRecord" WHERE id = ANY($1::int[])`, [usageIds]);
  expect(after).toHaveLength(usageIds.length);
  for (const row of after) {
    expect(row.chatId).toBeNull();
    expect(row.userId).toBe(ids.alice);
  }

  // Alice's usage page still counts them
  const usage = await request.get(api(`admin/user/${ids.alice}/usage`), { headers: bearer(admin.token) });
  expect(usage.ok()).toBeTruthy();
  const calls = (await usage.json()).data.byModel.reduce((n, m) => n + m.calls, 0);
  expect(calls).toBeGreaterThanOrEqual(usageIds.length);
});
