// Shared by the billing specs: buying plans through the mock Stripe server
import { createRequire } from "node:module";
import path from "node:path";
import { expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { BACKEND_DIR, BACKEND_ENV, MOCK_STRIPE_URL } from "../infra/config.js";
import { api, bearer, sql } from "./helpers.js";

const requireFromBackend = createRequire(path.join(BACKEND_DIR, "package.json"));
const Stripe = requireFromBackend("stripe");
const signer = new Stripe("sk_test_e2e_dummy");
const PASSWORD = "BillPass123!";

const hook = async (pathname) => {
  const res = await fetch(`${MOCK_STRIPE_URL}${pathname}`, { method: "POST" });
  if (!res.ok) throw new Error(`mock Stripe ${pathname}: ${res.status} ${await res.text()}`);
  return res.json();
};
export const pay = (sessionId) => hook(`/__pay/${sessionId}`);
export const renew = (subId) => hook(`/__renew/${subId}`);
export const setCard = (customerId, ok) => hook(`/__card/${customerId}?ok=${ok ? 1 : 0}`);
export const stripeState = async () => (await fetch(`${MOCK_STRIPE_URL}/__state`)).json();

let eventCounter = 0;
export async function sendEvent(request, type, object, secret = BACKEND_ENV.STRIPE_WEBHOOK_SECRET) {
  const payload = JSON.stringify({ id: `evt_${++eventCounter}`, object: "event", type, data: { object } });
  return request.post(api("purchase/webhook"), {
    headers: {
      "content-type": "application/json",
      "stripe-signature": signer.webhooks.generateTestHeaderString({ payload, secret }),
    },
    data: payload,
  });
}

// A new user on the free trial (1,000 credits) plus `bonus` other credits
export async function makeBuyer(request, name, bonus = 0) {
  const email = `${name}@e2e.test`;
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
  const [{ id }] = await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "totalTokens", "updatedAt")
     VALUES ('Buyer', $1, $2, true, $3, now()) RETURNING id`,
    [email, await bcrypt.hash(PASSWORD, 10), bonus]
  );
  const res = await request.post(api("auth/login"), { data: { email, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
  return { id, token: (await res.json()).token };
}

// A paid plan with its own models; returns its id
export async function makePlan(name, { tokens, monthly, yearly = null, models = [], carryOver = false }) {
  // A retry runs this again; the old plan may have buyers, so keep it aside
  await sql(`UPDATE "Subscription" SET name = name || ' old' WHERE name = $1`, [name]);
  const [{ id }] = await sql(
    `INSERT INTO "Subscription" (name, description, tokens, "planType", "priceMonthly", "priceYearly", "renewalType", "carryOverTokens", "updatedAt")
     VALUES ($1, '', $2, 'STANDARD', $3, $4, 'MONTHLY', $5, now()) RETURNING id`,
    [name, tokens, monthly, yearly, carryOver]
  );
  await sql(
    `INSERT INTO "SubscriptionAiModel" ("subscriptionId", "aiModelId")
     SELECT $1, id FROM "AiModel" WHERE name = ANY($2)`,
    [id, models]
  );
  return id;
}

export const post = (request, user, pathname, data = {}) =>
  request.post(api(`purchase/${pathname}`), { headers: bearer(user.token), data: { userId: user.id, ...data } });

export const checkout = (request, user, subscriptionId, renewalType = "MONTHLY") =>
  post(request, user, "create-subscription-session", { subscriptionId, renewalType });

// Checkout, payment and the success page
export async function buy(request, user, planId, renewalType = "MONTHLY") {
  const res = await checkout(request, user, planId, renewalType);
  expect(res.ok(), await res.text()).toBeTruthy();
  const { sessionId } = (await res.json()).data;
  const session = await pay(sessionId);
  const done = await post(request, user, "complete-subscription", { sessionId });
  expect(done.ok(), await done.text()).toBeTruthy();
  return { sessionId, subscription: session.subscription, customer: session.customer, body: await done.json() };
}

export const planStatus = async (request, user) =>
  (await (await request.get(api(`purchase/check-subscription/${user.id}`), { headers: bearer(user.token) })).json()).data;

export const credits = async (userId) =>
  (await sql(`SELECT "totalTokens"::float AS total, "planCredits"::float AS plan FROM "User" WHERE id = $1`, [userId]))[0];

// As if the user had spent some plan credits
export const spend = (userId, n) =>
  sql(`UPDATE "User" SET "totalTokens" = "totalTokens" - $2, "planCredits" = "planCredits" - $2 WHERE id = $1`, [userId, n]);

export const activePlans = (userId) =>
  sql(
    `SELECT s.name, u."stripeSubscriptionId" AS sub FROM "UserSubscription" u
       JOIN "Subscription" s ON s.id = u."subscriptionId" WHERE u."userId" = $1 AND u.active`,
    [userId]
  );
export const runningInStripe = async (customer) =>
  Object.values((await stripeState()).subscriptions).filter((s) => s.customer === customer && s.status !== "canceled");
export const transactions = (userId) =>
  sql(`SELECT tokens, amount, "subscriptionName" AS plan FROM "Transaction" WHERE "userId" = $1 ORDER BY id`, [userId]);
