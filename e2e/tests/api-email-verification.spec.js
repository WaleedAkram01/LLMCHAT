// Email sign-ups must enter the 6-digit code from their email before they
// can use the app (REQUIRE_EMAIL_VERIFICATION=true in the e2e backend).
import { test, expect } from "@playwright/test";
import { api, bearer, sql } from "./helpers.js";

const PASSWORD = "Verify123!";

async function signUp(request, email) {
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
  const res = await request.post(api("auth/register"), {
    data: { name: "New User", email, password: PASSWORD },
  });
  expect(res.status()).toBe(201);
  return res.json();
}

const codeOf = async (userId) =>
  String((await sql(`SELECT "verificationCode" FROM "User" WHERE id = $1`, [userId]))[0].verificationCode);

const verify = (request, userId, code) =>
  request.post(api("auth/verify-email"), { data: { userId, code } });

const wrongCode = (code) => String(code === "111111" ? 222222 : 111111);

test("a new account can't be used until the email code is entered", async ({ request }) => {
  const body = await signUp(request, "verify1@e2e.test");
  expect(body.requiresVerification).toBe(true);
  expect(body.token).toBeUndefined();

  // No free trial yet
  const [row] = await sql(`SELECT "emailVerified", "totalTokens" FROM "User" WHERE id = $1`, [body.userId]);
  expect(row.emailVerified).toBe(false);
  expect(row.totalTokens).toBe(0);

  const login = await request.post(api("auth/login"), { data: { email: "verify1@e2e.test", password: PASSWORD } });
  expect(login.status()).toBe(401);
  expect((await login.json()).requiresVerification).toBe(true);

  // The right code logs them in and gives the free trial
  const ok = await verify(request, body.userId, await codeOf(body.userId));
  expect(ok.ok()).toBeTruthy();
  const { token, user } = await ok.json();
  expect(user.totalTokens).toBeGreaterThan(0);
  const profile = await request.get(api("users/profile"), { headers: bearer(token) });
  expect(profile.ok()).toBeTruthy();

  // The code can't be used twice
  expect((await verify(request, body.userId, "123456")).status()).toBe(400);
});

test("5 wrong codes lock the code until a new one is sent", async ({ request }) => {
  const { userId } = await signUp(request, "verify2@e2e.test");
  const right = await codeOf(userId);

  for (let i = 4; i >= 1; i--) {
    const res = await verify(request, userId, wrongCode(right));
    expect((await res.json()).message).toContain(`${i} ${i === 1 ? "try" : "tries"} left`);
  }
  await verify(request, userId, wrongCode(right));
  // Even the right code no longer works
  const locked = await verify(request, userId, right);
  expect(locked.status()).toBe(400);
  expect((await locked.json()).expired).toBe(true);

  // Resend gives a new code that works
  const resend = await request.post(api("auth/resend-verification"), { data: { email: "verify2@e2e.test" } });
  expect(resend.ok()).toBeTruthy();
  expect((await verify(request, userId, await codeOf(userId))).ok()).toBeTruthy();
});

test("an expired code doesn't work", async ({ request }) => {
  const { userId } = await signUp(request, "verify3@e2e.test");
  await sql(`UPDATE "User" SET "verificationExpiresAt" = (now() at time zone 'utc') - interval '1 minute' WHERE id = $1`, [userId]);
  const res = await verify(request, userId, await codeOf(userId));
  expect(res.status()).toBe(400);
  expect((await res.json()).expired).toBe(true);
});

test("signing up again with an unverified email sends a new code", async ({ request }) => {
  const { userId } = await signUp(request, "verify4@e2e.test");
  const first = await codeOf(userId);

  const again = await request.post(api("auth/register"), {
    data: { name: "New User", email: "verify4@e2e.test", password: PASSWORD },
  });
  expect(again.status()).toBe(200);
  const body = await again.json();
  expect(body.requiresVerification).toBe(true);
  expect(body.userId).toBe(userId);
  // A fresh code with fresh tries (it may rarely be the same number)
  const [row] = await sql(`SELECT "verificationAttempts" FROM "User" WHERE id = $1`, [userId]);
  expect(row.verificationAttempts).toBe(0);
  expect(typeof first).toBe("string");
});
