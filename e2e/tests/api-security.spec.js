// API-level checks for the Tier 0 security fixes, against a real database.
import { test, expect } from "@playwright/test";
import { MOCK_LLM_URL, MODELS } from "../infra/config.js";
import {
  addToTrial,
  api,
  bearer,
  chat,
  clearMockRequests,
  loginApi,
  mockRequests,
  seededIds,
  sql,
} from "./helpers.js";

let alice, bob, admin, ids;

test.beforeAll(async ({ request }) => {
  ids = seededIds();
  alice = await loginApi(request, "alice");
  bob = await loginApi(request, "bob");
  admin = await loginApi(request, "admin");
});

test.describe("authentication", () => {
  const protectedRoutes = [
    ["post", "ai/chat"],
    ["get", "ai/models"],
    ["get", "ai/allModels"],
    ["post", "credits"],
    ["get", "credits/1/tokens"],
    ["get", "chats/user/1"],
    ["get", "conversation/user/1"],
    ["post", "referral/setup"],
    ["post", "purchase/complete-subscription"],
    ["post", "upload/upload"],
  ];

  for (const [method, route] of protectedRoutes) {
    test(`${method.toUpperCase()} /${route} requires a token`, async ({ request }) => {
      const res = await request[method](api(route));
      expect(res.status()).toBe(401);
    });
  }

  test("an invalid token gets 401, not 500", async ({ request }) => {
    const res = await request.get(api("ai/allModels"), { headers: bearer("garbage") });
    expect(res.status()).toBe(401);
  });

  test("public admin registration is gone", async ({ request }) => {
    const res = await request.post(api("admin/register"), {
      data: { name: "x", email: "evil@e2e.test", password: "password123" },
    });
    expect(res.status()).toBe(404);
  });

  test("security headers are set", async ({ request }) => {
    const res = await request.get(api("subscriptions"));
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  });
});

test.describe("authorization between users", () => {
  test("alice cannot read bob's conversations, chats, tokens or referrals", async ({ request }) => {
    for (const route of [
      `conversation/user/${ids.bob}`,
      `chats/user/${ids.bob}`,
      `credits/${ids.bob}/tokens`,
      `referral/info/${ids.bob}`,
      `purchase/payment-history/${ids.bob}`,
    ]) {
      const res = await request.get(api(route), { headers: bearer(alice.token) });
      expect(res.status(), route).toBe(403);
    }
  });

  test("alice cannot chat as bob (spending bob's credits)", async ({ request }) => {
    const res = await chat(request, alice.token, ids.bob, "hi");
    expect(res.status()).toBe(403);
  });

  test("alice cannot open or delete bob's conversation", async ({ request }) => {
    const bobChat = await chat(request, bob.token, ids.bob, "bob private question");
    expect(bobChat.ok()).toBeTruthy();
    const { conversationId, chatId } = (await bobChat.json()).data;

    const read = await request.get(api(`conversation/${conversationId}`), {
      headers: bearer(alice.token),
    });
    expect(read.status()).toBe(404);

    const del = await request.delete(api(`conversation/${conversationId}`), {
      headers: bearer(alice.token),
    });
    expect(del.status()).toBe(404);

    const chatRead = await request.get(api(`chats/id/${chatId}`), {
      headers: bearer(alice.token),
    });
    expect(chatRead.status()).toBe(404);

    const share = await request.get(api(`chats/share/generate/${chatId}`), {
      headers: bearer(alice.token),
    });
    expect(share.status()).toBe(404);

    // Bob still can
    const own = await request.get(api(`conversation/${conversationId}`), {
      headers: bearer(bob.token),
    });
    expect(own.ok()).toBeTruthy();
  });

  test("bob cannot edit alice's message through his own conversation", async ({ request }) => {
    const aliceRes = await chat(request, alice.token, ids.alice, "alice original text");
    const { conversationId: aliceConv } = (await aliceRes.json()).data;
    const [aliceMsg] = await sql(
      `SELECT m.id FROM "Message" m JOIN "Chat" c ON c.id = m."chatId"
       WHERE c."conversationId" = $1 AND m.role = 'user' ORDER BY m.id LIMIT 1`,
      [aliceConv]
    );

    const bobRes = await chat(request, bob.token, ids.bob, "bob own text");
    const { conversationId: bobConv } = (await bobRes.json()).data;

    const edit = await chat(request, bob.token, ids.bob, "hijacked", {
      conversationId: bobConv,
      isEditMode: true,
      editMessageId: aliceMsg.id,
    });
    expect(edit.status()).toBe(404);

    const [after] = await sql(`SELECT content FROM "Message" WHERE id = $1`, [aliceMsg.id]);
    expect(after.content).toBe("alice original text");
  });

  test("admin login gives the same answer for unknown email, non-admin and wrong password", async ({ request }) => {
    const tryLogin = (email, password) =>
      request.post(api("admin/login"), { data: { email, password } });
    const answers = await Promise.all([
      tryLogin("nobody@e2e.test", "Whatever123!"),
      tryLogin("alice@e2e.test", "Whatever123!"),
      tryLogin("admin@e2e.test", "Wrong-pass-123!"),
    ]);
    for (const res of answers) {
      expect(res.status()).toBe(401);
      expect((await res.json()).message).toBe("Invalid credentials");
    }
  });

  test("normal users cannot use admin endpoints", async ({ request }) => {
    const headers = bearer(alice.token);
    expect((await request.get(api("ai/allModels"), { headers })).status()).toBe(403);
    expect((await request.post(api("credits"), { headers, data: { creditsPerDollar: 1 } })).status()).toBe(403);
    expect((await request.post(api("referral/setup"), { headers, data: {} })).status()).toBe(403);
    expect((await request.get(api("admin/get-users"), { headers })).status()).toBe(403);
  });
});

test.describe("API keys never leak", () => {
  const secrets = MODELS.map((m) => m.key);

  test("user model list has no keys", async ({ request }) => {
    const res = await request.get(api(`ai/models?userId=${ids.alice}`), {
      headers: bearer(alice.token),
    });
    expect(res.ok()).toBeTruthy();
    const text = await res.text();
    for (const s of secrets) expect(text).not.toContain(s);
    const { models } = JSON.parse(text).data;
    expect(models.length).toBeGreaterThan(0);
    for (const m of models) expect(m).not.toHaveProperty("key");
  });

  test("public plan endpoints expose no keys", async ({ request }) => {
    const list = await request.get(api("subscriptions"));
    expect(list.ok()).toBeTruthy();
    const plans = (await list.json()).data;
    const withModels = plans.find((p) => p.aiModels?.length);
    expect(withModels).toBeTruthy();

    for (const path of ["subscriptions", "subscriptions/visible", "subscriptions/trial", `subscriptions/${withModels.id}`]) {
      const res = await request.get(api(path));
      const text = await res.text();
      for (const s of secrets) expect(text, path).not.toContain(s);
      expect(text, path).not.toContain('"key"');
    }
  });

  test("admin sees masked keys only", async ({ request }) => {
    const res = await request.get(api("ai/allModels"), { headers: bearer(admin.token) });
    expect(res.ok()).toBeTruthy();
    const text = await res.text();
    for (const s of secrets) expect(text).not.toContain(s);
    const { models } = JSON.parse(text).data;
    expect(models[0].key).toMatch(/^••••.{4}$/);
  });

  test("saving a model with its masked key keeps the real key", async ({ request }) => {
    const { models } = (
      await (await request.get(api("ai/allModels"), { headers: bearer(admin.token) })).json()
    ).data;
    const gpt = models.find((m) => m.name === "MockGPT");

    const upd = await request.put(api(`ai/models/${gpt.id}`), {
      headers: bearer(admin.token),
      data: { key: gpt.key, marginMultiplier: 2 },
    });
    expect(upd.ok()).toBeTruthy();

    await clearMockRequests();
    expect((await chat(request, alice.token, ids.alice, "key check")).ok()).toBeTruthy();
    const sent = await mockRequests();
    expect(sent.at(-1).authorization).toBe(`Bearer ${MODELS[0].key}`);
  });

  test("shared chats expose no key or email", async ({ request }) => {
    const res = await chat(request, alice.token, ids.alice, "share me");
    const { chatId } = (await res.json()).data;
    const gen = await request.get(api(`chats/share/generate/${chatId}`), {
      headers: bearer(alice.token),
    });
    expect(gen.ok()).toBeTruthy();
    const shareToken = (await gen.json()).shareUrl.split("/share/")[1];
    expect(shareToken).toBeTruthy();

    const view = await request.get(api(`chats/share/view/${shareToken}`));
    expect(view.ok()).toBeTruthy();
    const text = await view.text();
    for (const s of secrets) expect(text).not.toContain(s);
    expect(text).not.toContain("alice@e2e.test");
  });
});

test.describe("files", () => {
  test("chat cannot read arbitrary server files", async ({ request }) => {
    await clearMockRequests();
    const res = await chat(request, alice.token, ids.alice, "read it", {
      files: [
        { filename: "../../.env", path: "../../.env", originalName: ".env" },
        { filename: "server.js", path: "server.js", originalName: "server.js" },
      ],
    });
    expect(res.ok()).toBeTruthy();
    const sent = JSON.stringify(await mockRequests());
    expect(sent).not.toContain("DATABASE_URL");
    expect(sent).not.toContain("JWT_SECRET");
    expect(sent).not.toContain("app.listen");
  });

  test("users can only use and delete their own uploads", async ({ request }) => {
    const upload = await request.post(api("upload/upload"), {
      headers: bearer(alice.token),
      multipart: {
        files: { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("alice-secret-notes") },
      },
    });
    expect(upload.ok()).toBeTruthy();
    const [file] = (await upload.json()).files;
    expect(file).not.toHaveProperty("path");
    expect(file.filename.startsWith(`${ids.alice}_`)).toBeTruthy();

    // Bob references alice's file: must not reach the model
    await clearMockRequests();
    await chat(request, bob.token, ids.bob, "what does the file say", { files: [file] });
    expect(JSON.stringify(await mockRequests())).not.toContain("alice-secret-notes");

    // Alice can use it
    await clearMockRequests();
    await chat(request, alice.token, ids.alice, "what does the file say", { files: [file] });
    expect(JSON.stringify(await mockRequests())).toContain("alice-secret-notes");

    // Bob cannot delete it, alice can
    const bobDel = await request.delete(api(`upload/files/${file.filename}`), {
      headers: bearer(bob.token),
    });
    expect(bobDel.status()).toBe(404);
    const aliceDel = await request.delete(api(`upload/files/${file.filename}`), {
      headers: bearer(alice.token),
    });
    expect(aliceDel.ok()).toBeTruthy();
  });

  test("upload listing endpoint is removed", async ({ request }) => {
    const res = await request.get(api("upload/list"), { headers: bearer(admin.token) });
    expect(res.status()).toBe(404);
  });
});

test.describe("conversation isolation", () => {
  test("one user's prompts never reach another user's model calls", async ({ request }) => {
    await chat(request, alice.token, ids.alice, "alice-private-marker-42");
    await clearMockRequests();
    await chat(request, bob.token, ids.bob, "hello from bob");
    const sent = JSON.stringify(await mockRequests());
    expect(sent).toContain("hello from bob");
    expect(sent).not.toContain("alice-private-marker-42");
  });
});

test.describe("input validation", () => {
  test("object payloads cannot be smuggled into database filters", async ({ request }) => {
    const login = await request.post(api("auth/login"), {
      data: { email: { contains: "@" }, password: "x" },
    });
    expect(login.status()).toBe(400);

    const forgot = await request.post(api("auth/forgot-password"), {
      data: { email: { not: "" } },
    });
    expect(forgot.status()).toBe(400);
  });

  test("malformed chat requests are rejected with details", async ({ request }) => {
    const res = await request.post(api("ai/chat"), {
      headers: bearer(alice.token),
      data: { content: "hi", userId: { gt: 0 }, models: "MockGPT" },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    const fields = body.errors.map((e) => e.field);
    expect(fields).toContain("userId");
    expect(fields).toContain("models");
  });

  test("weak passwords are rejected at registration", async ({ request }) => {
    const res = await request.post(api("auth/register"), {
      data: { name: "Weak", email: "weak@e2e.test", password: "123" },
    });
    expect(res.status()).toBe(400);
  });

  test("every response carries a request id for tracing", async ({ request }) => {
    const res = await request.get(api("subscriptions"));
    expect(res.headers()["x-request-id"]).toMatch(/[0-9a-f-]{36}/);
  });
});

test.describe("frontend", () => {
  test.skip(!!process.env.E2E_API_ONLY, "the frontend is not started in E2E_API_ONLY mode");
  test("old Next.js email/auth API routes no longer exist", async ({ request }) => {
    for (const route of [
      "/api/send-verification-email",
      "/api/send-password-reset-email",
      "/api/verify-password-reset",
    ]) {
      const res = await request.post(route, { data: { email: "victim@example.com", code: "1" } });
      expect(res.status(), route).toBe(404);
    }
  });
});

test.describe("API keys at rest", () => {
  test("keys saved by an admin are encrypted in the database but still usable", async ({ request }) => {
    const plainKey = "sk-live-looking-secret-7777";
    const created = await request.post(api("ai/models"), {
      headers: bearer(admin.token),
      data: {
        name: "MockEncrypted",
        model: "mock-encrypted",
        key: plainKey,
        url: MOCK_LLM_URL,
        inputCostPer1MTokens: 1,
        outputCostPer1MTokens: 1,
        marginMultiplier: 1,
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();

    const [row] = await sql(`SELECT key FROM "AiModel" WHERE name = 'MockEncrypted'`);
    expect(row.key.startsWith("enc:v1:")).toBeTruthy();
    expect(row.key).not.toContain(plainKey);

    const list = await request.get(api("ai/allModels"), { headers: bearer(admin.token) });
    const model = (await list.json()).data.models.find((m) => m.name === "MockEncrypted");
    expect(model.key).toBe("••••7777");

    await clearMockRequests();
    await addToTrial(model.id);
    const res = await request.post(api("ai/chat"), {
      headers: bearer(alice.token),
      data: { content: "encrypted key check", models: ["MockEncrypted"], userId: ids.alice },
    });
    expect(res.ok()).toBeTruthy();
    expect((await mockRequests()).at(-1).authorization).toBe(`Bearer ${plainKey}`);

    const del = await request.delete(api(`ai/models/${model.id}`), { headers: bearer(admin.token) });
    expect(del.ok()).toBeTruthy();
  });
});
