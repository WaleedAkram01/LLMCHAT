// Guest mode: free models without an account, limited per day.
import { test, expect } from "@playwright/test";
import { api, bearer, clearMockRequests, loginApi, mockRequests, sql } from "./helpers.js";

const LIMIT = 3;
let admin;

test.beforeAll(async ({ request }) => {
  admin = await loginApi(request, "admin");
  const res = await request.put(api("admin/settings"), {
    headers: bearer(admin.token),
    data: { guestDailyLimit: LIMIT },
  });
  expect(res.ok()).toBeTruthy();
});

test.beforeEach(async () => {
  await sql(`DELETE FROM "GuestUsage"`);
});

const newGuest = async (request) => {
  const res = await request.post(api("guest/session"));
  expect(res.ok()).toBeTruthy();
  return (await res.json()).data;
};
const guestChat = (request, token, data) =>
  request.post(api("guest/chat"), { headers: { "X-Guest-Token": token }, data });

test("a guest sees only guest models and the daily limit", async ({ request }) => {
  const session = await newGuest(request);
  expect(session.models.map((m) => m.name).sort()).toEqual(["MockBroken", "MockGPT"]);
  expect(session.remaining).toBe(LIMIT);
  expect(JSON.stringify(session)).not.toContain("sk-mock");
});

test("a guest can chat with a guest model, with history from the browser", async ({ request }) => {
  const { token } = await newGuest(request);
  await clearMockRequests();
  const res = await guestChat(request, token, {
    content: "guest question",
    models: ["MockGPT"],
    history: [
      { role: "user", content: "earlier guest prompt" },
      { role: "assistant", content: "earlier answer" },
    ],
  });
  expect(res.ok()).toBeTruthy();
  const data = (await res.json()).data;
  expect(data.responses[0].response).toContain("guest question");
  expect(data.remaining).toBe(LIMIT - 1);
  expect(JSON.stringify(await mockRequests())).toContain("earlier guest prompt");
});

test("guests cannot use models that are not guest-allowed", async ({ request }) => {
  const { token } = await newGuest(request);
  await clearMockRequests();
  const res = await guestChat(request, token, { content: "hi", models: ["MockClaude"] });
  expect(res.status()).toBe(400);
  expect(await mockRequests()).toHaveLength(0);
});

test("the daily limit blocks further guest messages", async ({ request }) => {
  const { token } = await newGuest(request);
  for (let i = 0; i < LIMIT; i++) {
    expect((await guestChat(request, token, { content: `msg ${i}`, models: ["MockGPT"] })).ok()).toBeTruthy();
  }
  const blocked = await guestChat(request, token, { content: "one more", models: ["MockGPT"] });
  expect(blocked.status()).toBe(429);
  expect((await blocked.json()).limitReached).toBe(true);
});

test("a new guest token from the same IP is still capped", async ({ request }) => {
  // Three times the per-guest limit per IP
  for (let g = 0; g < 3; g++) {
    const { token } = await newGuest(request);
    for (let i = 0; i < LIMIT; i++) {
      expect((await guestChat(request, token, { content: `ip ${g}-${i}`, models: ["MockGPT"] })).ok()).toBeTruthy();
    }
  }
  const { token } = await newGuest(request);
  expect((await guestChat(request, token, { content: "over ip cap", models: ["MockGPT"] })).status()).toBe(429);
});

test("guest requests need a valid guest token, and a guest token is not a login", async ({ request }) => {
  expect((await guestChat(request, "forged", { content: "x", models: ["MockGPT"] })).status()).toBe(401);
  const { token } = await newGuest(request);
  const asUser = await request.get(api("ai/models"), { headers: bearer(token) });
  expect(asUser.status()).toBe(401);
});

test("a failing guest model returns an error card", async ({ request }) => {
  const { token } = await newGuest(request);
  const res = await guestChat(request, token, { content: "hello", models: ["MockGPT", "MockBroken"] });
  const { responses } = (await res.json()).data;
  expect(responses.find((r) => r.name === "MockBroken").error).toBe(true);
  expect(responses.find((r) => r.name === "MockGPT").error).toBe(false);
});
