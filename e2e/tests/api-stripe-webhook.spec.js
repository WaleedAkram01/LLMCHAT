// Stripe webhooks: signature verification, idempotent crediting, renewals.
// Events are signed locally with the same secret the backend uses.
import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";
import { BACKEND_DIR, BACKEND_ENV } from "../infra/config.js";
import { api, balanceOf, proPlanId, seededIds, sql } from "./helpers.js";

const requireFromBackend = createRequire(path.join(BACKEND_DIR, "package.json"));
const Stripe = requireFromBackend("stripe");
const stripe = new Stripe("sk_test_e2e_dummy");

let ids, planId;

test.beforeAll(() => {
  ids = seededIds();
  planId = proPlanId();
});

let eventCounter = 0;
async function sendEvent(request, type, object, { secret = BACKEND_ENV.STRIPE_WEBHOOK_SECRET } = {}) {
  const payload = JSON.stringify({
    id: `evt_e2e_${++eventCounter}`,
    object: "event",
    type,
    data: { object },
  });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return request.post(api("purchase/webhook"), {
    headers: { "content-type": "application/json", "stripe-signature": signature },
    data: payload,
  });
}

const checkoutSession = (overrides = {}) => ({
  id: "cs_e2e_dave_1",
  object: "checkout.session",
  mode: "subscription",
  status: "complete",
  payment_status: "paid",
  payment_intent: null,
  subscription: "sub_e2e_dave",
  metadata: {
    userId: String(ids.dave),
    subscriptionId: String(planId),
    renewalType: "MONTHLY",
  },
  ...overrides,
});

const invoice = (id, billingReason) => ({
  id,
  object: "invoice",
  billing_reason: billingReason,
  subscription: "sub_e2e_dave",
  amount_paid: 1000,
  lines: { data: [{ period: { end: Math.floor(Date.now() / 1000) + 30 * 86400 } }] },
});

const transactionsFor = (userId) =>
  sql(`SELECT "paymentIntentId", tokens FROM "Transaction" WHERE "userId" = $1`, [userId]);

test("events with a bad or missing signature are rejected", async ({ request }) => {
  const before = await balanceOf(ids.dave);

  const forged = await sendEvent(request, "checkout.session.completed", checkoutSession(), {
    secret: "whsec_attacker",
  });
  expect(forged.status()).toBe(400);

  const unsigned = await request.post(api("purchase/webhook"), {
    headers: { "content-type": "application/json" },
    data: JSON.stringify({ type: "checkout.session.completed", data: { object: checkoutSession() } }),
  });
  expect(unsigned.status()).toBe(400);

  expect(await balanceOf(ids.dave)).toBe(before);
  expect(await transactionsFor(ids.dave)).toHaveLength(0);
});

test("checkout completion activates the plan and credits tokens once", async ({ request }) => {
  const before = await balanceOf(ids.dave);

  const first = await sendEvent(request, "checkout.session.completed", checkoutSession());
  expect(first.status()).toBe(200);
  expect(await balanceOf(ids.dave)).toBe(before + 5000);

  // Stripe retries deliveries: the same session must not credit again
  const replay = await sendEvent(request, "checkout.session.completed", checkoutSession());
  expect(replay.status()).toBe(200);
  expect(await balanceOf(ids.dave)).toBe(before + 5000);

  const [sub] = await sql(
    `SELECT active, "stripeSubscriptionId" FROM "UserSubscription" WHERE "userId" = $1 AND "subscriptionId" = $2`,
    [ids.dave, planId]
  );
  expect(sub).toMatchObject({ active: true, stripeSubscriptionId: "sub_e2e_dave" });
  expect(await transactionsFor(ids.dave)).toHaveLength(1);
});

test("concurrent deliveries of one session credit exactly once", async ({ request }) => {
  const before = await balanceOf(ids.dave);
  const session = checkoutSession({ id: "cs_e2e_dave_concurrent" });

  const results = await Promise.all(
    Array.from({ length: 5 }, () => sendEvent(request, "checkout.session.completed", session))
  );
  for (const r of results) expect(r.status()).toBe(200);

  expect(await balanceOf(ids.dave)).toBe(before + 5000);
});

test("only renewal invoices add tokens, and only once", async ({ request }) => {
  const before = await balanceOf(ids.dave);

  // The first invoice of a subscription is already paid for via checkout
  const initial = await sendEvent(request, "invoice.payment_succeeded", invoice("in_e2e_1", "subscription_create"));
  expect(initial.status()).toBe(200);
  expect(await balanceOf(ids.dave)).toBe(before);

  const renewal = await sendEvent(request, "invoice.payment_succeeded", invoice("in_e2e_2", "subscription_cycle"));
  expect(renewal.status()).toBe(200);
  expect(await balanceOf(ids.dave)).toBe(before + 5000);

  const replay = await sendEvent(request, "invoice.payment_succeeded", invoice("in_e2e_2", "subscription_cycle"));
  expect(replay.status()).toBe(200);
  expect(await balanceOf(ids.dave)).toBe(before + 5000);
});

test("subscription cancellation deactivates the plan", async ({ request }) => {
  const res = await sendEvent(request, "customer.subscription.deleted", {
    id: "sub_e2e_dave",
    object: "subscription",
    status: "canceled",
  });
  expect(res.status()).toBe(200);

  const [sub] = await sql(
    `SELECT active, "stripeSubscriptionStatus" FROM "UserSubscription" WHERE "stripeSubscriptionId" = $1`,
    ["sub_e2e_dave"]
  );
  expect(sub).toMatchObject({ active: false, stripeSubscriptionStatus: "canceled" });
});
