// Stripe webhooks: signature check, credits exactly once, renewals, and plans
// that end. Events are signed locally with the secret the backend uses.
import { test, expect } from "@playwright/test";
import { api } from "./helpers.js";
import {
  activePlans, buy, checkout, credits, makeBuyer, makePlan, pay, planStatus, renew, sendEvent, setCard,
  spend, stripeState, transactions,
} from "./billing-helpers.js";

let planId;
test.beforeAll(async () => {
  planId = await makePlan("Hook Plan", { tokens: 5000, monthly: 10 });
});

const subEvent = (type, id) => [type, { id, object: "subscription" }];
const invoiceEvent = async (type, subId) => {
  const { subscriptions, invoices } = await stripeState();
  return [type, invoices[subscriptions[subId].latest_invoice]];
};

test("events with a bad or missing signature are rejected", async ({ request }) => {
  const u = await makeBuyer(request, "hook-forged");
  const { sessionId } = (await (await checkout(request, u, planId)).json()).data;
  const session = await pay(sessionId);

  expect((await sendEvent(request, "checkout.session.completed", session, "whsec_attacker")).status()).toBe(400);
  const unsigned = await request.post(api("purchase/webhook"), {
    headers: { "content-type": "application/json" },
    data: JSON.stringify({ type: "checkout.session.completed", data: { object: session } }),
  });
  expect(unsigned.status()).toBe(400);
  expect(await transactions(u.id)).toHaveLength(0);
});

test("one payment is credited once, whatever arrives and however often", async ({ request }) => {
  const u = await makeBuyer(request, "hook-once");
  const { sessionId } = (await (await checkout(request, u, planId)).json()).data;
  const session = await pay(sessionId);

  const results = await Promise.all([
    sendEvent(request, "checkout.session.completed", session),
    sendEvent(request, "checkout.session.completed", session),
    sendEvent(request, ...(await invoiceEvent("invoice.paid", session.subscription))),
    sendEvent(request, ...(await invoiceEvent("invoice.payment_succeeded", session.subscription))),
    sendEvent(request, ...subEvent("customer.subscription.updated", session.subscription)),
  ]);
  for (const r of results) expect(r.status()).toBe(200);

  expect(await credits(u.id)).toEqual({ total: 5000, plan: 5000 });
  expect(await transactions(u.id)).toEqual([{ tokens: 5000, amount: 10, plan: "Hook Plan" }]);
});

test("a renewal replaces the old credits, once", async ({ request }) => {
  const u = await makeBuyer(request, "hook-renew", 70);
  const { subscription } = await buy(request, u, planId);
  await spend(u.id, 1200);
  expect(await credits(u.id)).toEqual({ total: 3870, plan: 3800 });

  await renew(subscription);
  const event = await invoiceEvent("invoice.paid", subscription);
  expect((await sendEvent(request, ...event)).status()).toBe(200);
  expect((await sendEvent(request, ...event)).status()).toBe(200);
  // 3,800 old credits are gone, the 70 bonus credits are not
  expect(await credits(u.id)).toEqual({ total: 5070, plan: 5000 });
  expect(await transactions(u.id)).toHaveLength(2);
});

test("a failed renewal gives no credits, keeps the plan for now, and asks for a card", async ({ request }) => {
  const u = await makeBuyer(request, "hook-pastdue");
  const { subscription, customer } = await buy(request, u, planId);
  await spend(u.id, 4000);
  await setCard(customer, false);
  await renew(subscription);
  expect((await sendEvent(request, ...(await invoiceEvent("invoice.payment_failed", subscription)))).status()).toBe(200);

  expect(await credits(u.id)).toEqual({ total: 1000, plan: 1000 });
  const status = await planStatus(request, u);
  expect(status.hasActiveSubscription).toBe(true);
  expect(status.subscription.stripeSubscriptionStatus).toBe("past_due");
});

test("when the subscription ends, the plan and its credits end, bonus credits stay", async ({ request }) => {
  const u = await makeBuyer(request, "hook-deleted", 70);
  const { subscription } = await buy(request, u, planId);
  const { subscriptions } = await stripeState();
  expect(subscriptions[subscription].status).toBe("active");
  await fetch(`http://127.0.0.1:4011/v1/subscriptions/${subscription}`, { method: "DELETE" });
  expect((await sendEvent(request, ...subEvent("customer.subscription.deleted", subscription))).status()).toBe(200);

  expect(await activePlans(u.id)).toEqual([]);
  expect(await credits(u.id)).toEqual({ total: 70, plan: 0 });
});

test("events about customers we don't know are ignored", async ({ request }) => {
  const u = await makeBuyer(request, "hook-unknown");
  const { subscription } = await buy(request, u, planId);
  await import("./helpers.js").then(({ sql }) =>
    sql(`UPDATE "User" SET "stripeCustomerId" = NULL WHERE id = $1`, [u.id]));
  await renew(subscription);
  expect((await sendEvent(request, ...(await invoiceEvent("invoice.paid", subscription)))).status()).toBe(200);
  expect(await transactions(u.id)).toHaveLength(1);
});
