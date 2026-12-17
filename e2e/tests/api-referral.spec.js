// Referral program: both people get credits once the friend's email is
// verified, and the referrer only up to a cap.
import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { api, bearer, sql } from "./helpers.js";

const REFERRER = "referrer@e2e.test";
const CODE = "E2EREFCODE";

async function makeReferrer() {
  await sql(`DELETE FROM "User" WHERE email = $1 OR "referralCode" = $2`, [REFERRER, CODE]);
  const [row] = await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "referralCode", "totalTokens", "updatedAt")
     VALUES ('Referrer', $1, $2, true, $3, 0, now()) RETURNING id`,
    [REFERRER, await bcrypt.hash("RefPass123!", 10), CODE]
  );
  return row.id;
}

// Signs a friend up with the link and enters the emailed code
async function friendJoins(request, email) {
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
  const res = await request.post(api("auth/register"), {
    data: { name: "Friend", email, password: "FriendPass123!", referredByUserId: CODE },
  });
  expect(res.status()).toBe(201);
  const { userId } = await res.json();
  const [{ verificationCode }] = await sql(`SELECT "verificationCode" FROM "User" WHERE id = $1`, [userId]);
  return request.post(api("auth/verify-email"), { data: { userId, code: String(verificationCode) } });
}

const userRow = async (email) =>
  (await sql(`SELECT "totalTokens", "tokensEarned", "referralCount" FROM "User" WHERE email = $1`, [email]))[0];

test("nobody gets referral credits before the friend verifies their email", async ({ request }) => {
  await makeReferrer();
  await sql(`DELETE FROM "User" WHERE email = 'unverified-friend@e2e.test'`);
  const res = await request.post(api("auth/register"), {
    data: { name: "Friend", email: "unverified-friend@e2e.test", password: "FriendPass123!", referredByUserId: CODE },
  });
  expect(res.status()).toBe(201);

  expect((await userRow(REFERRER)).totalTokens).toBe(0);
  expect((await userRow("unverified-friend@e2e.test")).tokensEarned).toBe(0);
});

test("a friend who joins with the link gives both people credits", async ({ request }) => {
  await makeReferrer();

  const verified = await friendJoins(request, "friend1@e2e.test");
  expect(verified.ok()).toBeTruthy();
  expect((await verified.json()).referralBonus).toBe(5000);

  const referrer = await userRow(REFERRER);
  expect(referrer.referralCount).toBe(1);
  expect(referrer.totalTokens).toBe(10000);
  expect((await userRow("friend1@e2e.test")).tokensEarned).toBe(5000);

  // The referral page gets the numbers from the API
  const { token } = await (
    await request.post(api("auth/login"), { data: { email: REFERRER, password: "RefPass123!" } })
  ).json();
  const id = (await sql(`SELECT id FROM "User" WHERE email = $1`, [REFERRER]))[0].id;
  const info = await (await request.get(api(`referral/info/${id}`), { headers: bearer(token) })).json();
  expect(info.data.rewards).toEqual({ referrer: 10000, newUser: 5000, maxRewarded: 20 });
});

test("after 20 friends the referrer is still counted but gets no more credits", async ({ request }) => {
  const id = await makeReferrer();
  await sql(`UPDATE "User" SET "referralCount" = 20, "totalTokens" = 7 WHERE id = $1`, [id]);

  expect((await friendJoins(request, "friend21@e2e.test")).ok()).toBeTruthy();

  const referrer = await userRow(REFERRER);
  expect(referrer.referralCount).toBe(21);
  expect(referrer.totalTokens).toBe(7);
  // The friend still gets their bonus
  expect((await userRow("friend21@e2e.test")).tokensEarned).toBe(5000);
});
