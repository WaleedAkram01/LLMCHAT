// Stop: when the user cancels a message while the models are still answering,
// the prompt stays in the chat (marked stopped), the answers are dropped and
// their credits come back.
import { test, expect } from "@playwright/test";
import { api, bearer, chat, loginApi, seededIds, sql } from "./helpers.js";

let alice, ids;

test.beforeAll(async ({ request }) => {
  ids = seededIds();
  alice = await loginApi(request, "alice");
});

const credits = async () =>
  (await sql(`SELECT "totalTokens" FROM "User" WHERE id = $1`, [ids.alice]))[0].totalTokens;

// Sends a message and presses Stop while the model is still answering (the
// mock model takes 1.5 s for SLOWREPLY)
let n = 0;
const stop = (request, requestId, token = alice.token) =>
  request.post(api("ai/chat/stop"), { headers: bearer(token), data: { requestId } });
const send = (request, data) =>
  request.post(api("ai/chat"), {
    headers: bearer(alice.token),
    data: { models: ["MockGPT"], userId: ids.alice, ...data },
  });
const sendAndStop = async (request, data) => {
  const requestId = `stop-test-${++n}`;
  const answer = send(request, { requestId, ...data });
  await new Promise((r) => setTimeout(r, 500));
  expect((await stop(request, requestId)).ok()).toBeTruthy();
  const res = await answer;
  expect(res.ok()).toBeTruthy();
  expect((await res.json()).data.stopped).toBe(true);
};

const getConv = async (request, conversationId) =>
  (await (await request.get(api(`conversation/${conversationId}`), { headers: bearer(alice.token) })).json()).data;
const messagesOf = (conv) => conv.chats.flatMap((c) => c.messages);

test("a stopped prompt stays in the chat, its answer is dropped and refunded", async ({ request }) => {
  const first = await chat(request, alice.token, ids.alice, "a normal first question");
  expect(first.ok()).toBeTruthy();
  const { conversationId } = (await first.json()).data;
  const before = await credits();

  await sendAndStop(request, { content: "SLOWREPLY stop me", conversationId });
  // Let the model finish and the server clean up
  await new Promise((r) => setTimeout(r, 3500));

  const msgs = messagesOf(await getConv(request, conversationId));
  const prompt = msgs.find((m) => m.role === "user" && m.content === "SLOWREPLY stop me");
  expect(prompt?.isStopped).toBe(true);
  expect(msgs.some((m) => m.role === "assistant" && m.content.includes("stop me"))).toBe(false);
  expect(msgs.some((m) => m.content === "a normal first question")).toBe(true);
  expect(await credits()).toBeCloseTo(before, 5);
});

test("stopping the first message of a new conversation keeps the conversation and prompt", async ({ request }) => {
  const created = await request.post(api("conversation"), {
    headers: bearer(alice.token),
    data: { userId: ids.alice, title: "SLOWREPLY new" },
  });
  expect(created.ok()).toBeTruthy();
  const conversationId = (await created.json()).data.id;

  await sendAndStop(request, { content: "SLOWREPLY first message", conversationId });
  await new Promise((r) => setTimeout(r, 3500));

  const msgs = messagesOf(await getConv(request, conversationId));
  expect(msgs).toHaveLength(1);
  expect(msgs[0]).toMatchObject({ role: "user", content: "SLOWREPLY first message", isStopped: true });
});

test("editing a stopped prompt answers it and clears the stopped mark", async ({ request }) => {
  const created = await request.post(api("conversation"), {
    headers: bearer(alice.token),
    data: { userId: ids.alice, title: "edit after stop" },
  });
  const conversationId = (await created.json()).data.id;
  await sendAndStop(request, { content: "SLOWREPLY edit me later", conversationId });
  await new Promise((r) => setTimeout(r, 3500));
  const prompt = messagesOf(await getConv(request, conversationId))[0];

  const res = await request.post(api("ai/chat"), {
    headers: bearer(alice.token),
    data: {
      models: ["MockGPT"],
      userId: ids.alice,
      conversationId,
      content: "edited question",
      isEditMode: true,
      editMessageId: prompt.id,
    },
  });
  expect(res.ok()).toBeTruthy();
  const msgs = messagesOf(await getConv(request, conversationId));
  const edited = msgs.find((m) => m.role === "user");
  expect(edited).toMatchObject({ content: "edited question", isStopped: false, isEdited: true });
  expect(msgs.some((m) => m.role === "assistant" && m.content.includes("edited question"))).toBe(true);
});

const newConversation = async (request, title) =>
  (
    await (
      await request.post(api("conversation"), {
        headers: bearer(alice.token),
        data: { userId: ids.alice, title },
      })
    ).json()
  ).data.id;

test("Stop doesn't wait for the model, and the late answer never appears", async ({ request }) => {
  const conversationId = await newConversation(request, "quick stop");
  const started = Date.now();
  await sendAndStop(request, { content: "SLOWREPLY quick", conversationId });
  expect(Date.now() - started).toBeLessThan(1400);
  await new Promise((r) => setTimeout(r, 2000));
  expect(messagesOf(await getConv(request, conversationId))).toHaveLength(1);
});

test("Stop that arrives before the message still stops it", async ({ request }) => {
  const conversationId = await newConversation(request, "early stop");
  await stop(request, "early-1");
  const res = await send(request, { requestId: "early-1", content: "too late", conversationId });
  expect((await res.json()).data.stopped).toBe(true);
  expect(messagesOf(await getConv(request, conversationId))).toMatchObject([
    { role: "user", content: "too late", isStopped: true },
  ]);
});

test("another user can't stop my message", async ({ request }) => {
  const bob = await loginApi(request, "bob");
  const conversationId = await newConversation(request, "not yours");
  const answer = send(request, { requestId: "mine-1", content: "SLOWREPLY mine", conversationId });
  await new Promise((r) => setTimeout(r, 300));
  await stop(request, "mine-1", bob.token);
  const data = (await (await answer).json()).data;
  expect(data.stopped).toBeUndefined();
  expect(data.responses).toHaveLength(1);
});

test("closing the page doesn't lose the answer", async ({ request }) => {
  const conversationId = await newConversation(request, "closed tab");
  await request
    .post(api("ai/chat"), {
      headers: bearer(alice.token),
      data: { models: ["MockGPT"], userId: ids.alice, content: "SLOWREPLY closed", conversationId },
      timeout: 400,
    })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 3000));
  expect(messagesOf(await getConv(request, conversationId))).toHaveLength(2);
});

test("stopping an edit doesn't refund the earlier answer", async ({ request }) => {
  const first = await chat(request, alice.token, ids.alice, "answered and paid");
  const { conversationId } = (await first.json()).data;
  const before = await credits();
  const prompt = messagesOf(await getConv(request, conversationId)).find((m) => m.role === "user");
  await sendAndStop(request, {
    content: "SLOWREPLY edited then stopped",
    conversationId,
    isEditMode: true,
    editMessageId: prompt.id,
  });
  await new Promise((r) => setTimeout(r, 3000));
  expect(await credits()).toBeCloseTo(before, 5);
  expect(messagesOf(await getConv(request, conversationId))).toMatchObject([
    { role: "user", content: "SLOWREPLY edited then stopped", isStopped: true },
  ]);
});

test("an edit without models is refused and keeps the old answer", async ({ request }) => {
  const first = await chat(request, alice.token, ids.alice, "keep my answer");
  const { conversationId } = (await first.json()).data;
  const prompt = messagesOf(await getConv(request, conversationId)).find((m) => m.role === "user");
  const res = await send(request, {
    models: [],
    content: "changed",
    conversationId,
    isEditMode: true,
    editMessageId: prompt.id,
  });
  expect(res.status()).toBe(400);
  const msgs = messagesOf(await getConv(request, conversationId));
  expect(msgs.map((m) => m.content)).toContain("keep my answer");
  expect(msgs).toHaveLength(2);
});

test("a message nobody stopped is kept as usual", async ({ request }) => {
  const res = await chat(request, alice.token, ids.alice, "SLOWREPLY but I wait");
  expect(res.ok()).toBeTruthy();
  const { conversationId } = (await res.json()).data;
  const conv = await (await request.get(api(`conversation/${conversationId}`), { headers: bearer(alice.token) })).text();
  expect(conv).toContain("SLOWREPLY but I wait");
});
