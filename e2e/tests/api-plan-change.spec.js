// Buying, upgrading, downgrading and cancelling: one user, one plan, and
// credits that are replaced instead of piling up.
import { test, expect } from "@playwright/test";
import { api, bearer, chat, loginApi, sql } from "./helpers.js";
import {
  activePlans, buy, checkout, credits, makeBuyer, makePlan, pay, planStatus, post, renew, runningInStripe,
  setCard, spend, stripeState, transactions,
} from "./billing-helpers.js";

let basic, standard;
test.beforeAll(async () => {
  basic = await makePlan("Change Basic", { tokens: 1000, monthly: 20, yearly: 200, models: ["MockGPT"] });
  standard = await makePlan("Change Standard", {
    tokens: 3000, monthly: 40, yearly: 400, models: ["MockGPT", "MockClaude"],
  });
});
const change = (request, u, subscriptionId, renewalType = "MONTHLY", preview = false) =>
  post(request, u, preview ? "change-plan/preview" : "change-plan", { subscriptionId, renewalType });

// The period is over for us too (the mock's new period has already begun)
const endPeriodLocally = (userId) =>
  sql(`UPDATE "UserSubscription" SET "currentPeriodEnd" = (now() at time zone 'utc') - interval '1 hour' WHERE "userId" = $1 AND active`, [userId]);

test("a first plan replaces the trial credits and keeps bonus credits", async ({ request }) => {
  const u = await makeBuyer(request, "pc-first", 50);
  expect(await credits(u.id)).toEqual({ total: 1050, plan: 1000 });
  const { body } = await buy(request, u, basic);
  expect(body.data.tokensAdded).toBe(1000);
  expect(await credits(u.id)).toEqual({ total: 1050, plan: 1000 });
  expect((await activePlans(u.id)).map((p) => p.name)).toEqual(["Change Basic"]);
});

test("opening the success page again gives nothing more", async ({ request }) => {
  const u = await makeBuyer(request, "pc-replay");
  const { sessionId } = await buy(request, u, basic);
  await spend(u.id, 600);
  const again = await post(request, u, "complete-subscription", { sessionId });
  expect((await again.json()).data.tokensAdded).toBe(1000);
  expect(await credits(u.id)).toEqual({ total: 400, plan: 400 });
});

test("payments stored under the old session reference are not credited again", async ({ request }) => {
  const u = await makeBuyer(request, "pc-oldref");
  const { sessionId } = await buy(request, u, basic);
  await sql(`UPDATE "Transaction" SET "paymentIntentId" = $2 WHERE "userId" = $1`, [u.id, sessionId]);
  await spend(u.id, 900);
  await planStatus(request, u);
  await post(request, u, "complete-subscription", { sessionId });
  expect(await credits(u.id)).toEqual({ total: 100, plan: 100 });
});

test("an upgrade keeps one subscription, charges less for unused credits and replaces them", async ({ request }) => {
  const u = await makeBuyer(request, "pc-up", 50);
  const { customer, subscription } = await buy(request, u, basic);
  await spend(u.id, 400); // 600 of 1,000 left = $12 of $20

  const quote = (await (await change(request, u, standard, "MONTHLY", true)).json()).data;
  expect(quote).toMatchObject({ kind: "upgrade", discount: 12, dueToday: 28, credits: 3000, bonusCredits: 50 });

  const res = await change(request, u, standard);
  expect(res.ok(), await res.text()).toBeTruthy();
  expect(await credits(u.id)).toEqual({ total: 3050, plan: 3000 });
  expect(await activePlans(u.id)).toEqual([{ name: "Change Standard", sub: subscription }]);
  expect(await runningInStripe(customer)).toHaveLength(1);
  expect((await transactions(u.id)).at(-1)).toEqual({ tokens: 3000, amount: 28, plan: "Change Standard" });
});

test("spent credits give no discount", async ({ request }) => {
  const u = await makeBuyer(request, "pc-spent");
  await buy(request, u, basic);
  await spend(u.id, 1000);
  const quote = (await (await change(request, u, standard, "MONTHLY", true)).json()).data;
  expect(quote).toMatchObject({ discount: 0, dueToday: 40 });
});

test("double-clicking upgrade charges once", async ({ request }) => {
  const u = await makeBuyer(request, "pc-double");
  await buy(request, u, basic);
  const results = await Promise.all([1, 2, 3].map(() => change(request, u, standard)));
  expect(results.filter((r) => r.ok())).toHaveLength(1);
  expect(await transactions(u.id)).toHaveLength(2);
});

test("a refused card changes nothing", async ({ request }) => {
  const u = await makeBuyer(request, "pc-declined");
  const { customer } = await buy(request, u, basic);
  await spend(u.id, 400);
  await setCard(customer, false);
  const res = await change(request, u, standard);
  expect(res.status()).toBe(422);
  expect((await res.json()).message).toContain("Your plan has not changed");
  expect(await credits(u.id)).toEqual({ total: 600, plan: 600 });
  expect((await activePlans(u.id)).map((p) => p.name)).toEqual(["Change Basic"]);
  // The discount must not be left for the next invoice
  const { invoiceitems } = await stripeState();
  expect(Object.values(invoiceitems).filter((i) => i.customer === customer)).toEqual([]);
});

test("a downgrade waits for the renewal, without webhooks too", async ({ request }) => {
  const u = await makeBuyer(request, "pc-down");
  const { subscription } = await buy(request, u, standard);
  await spend(u.id, 500);
  const res = await change(request, u, basic);
  expect((await res.json()).data).toMatchObject({ kind: "downgrade", dueToday: 0 });
  // Nothing changes yet
  expect(await credits(u.id)).toEqual({ total: 2500, plan: 2500 });
  const status = await planStatus(request, u);
  expect(status.subscription).toMatchObject({ name: "Change Standard", pendingPlan: { name: "Change Basic" } });

  // Stripe renews; no webhook arrives; the user just sends a message
  await renew(subscription);
  await endPeriodLocally(u.id);
  const answer = await chat(request, u.token, u.id, "hello", { models: ["MockGPT"] });
  expect(answer.ok(), await answer.text()).toBeTruthy();
  expect((await activePlans(u.id)).map((p) => p.name)).toEqual(["Change Basic"]);
  expect((await transactions(u.id)).at(-1)).toEqual({ tokens: 1000, amount: 20, plan: "Change Basic" });
  const after = await credits(u.id);
  expect(after.plan).toBeLessThanOrEqual(1000);
  expect(after.plan).toBeGreaterThan(900);
});

test("a planned downgrade can be taken back", async ({ request }) => {
  const u = await makeBuyer(request, "pc-keep");
  const { subscription } = await buy(request, u, standard);
  await change(request, u, basic);
  expect((await (await change(request, u, standard)).json()).data.kind).toBe("keep");
  await renew(subscription);
  await endPeriodLocally(u.id);
  expect((await planStatus(request, u)).subscription).toMatchObject({ name: "Change Standard", pendingPlan: null });
  expect((await transactions(u.id)).at(-1).plan).toBe("Change Standard");
});

test("a yearly plan gives the year's credits at once, and can't turn monthly midway", async ({ request }) => {
  const u = await makeBuyer(request, "pc-year");
  await buy(request, u, basic, "YEARLY");
  expect(await credits(u.id)).toEqual({ total: 12000, plan: 12000 });
  const status = await planStatus(request, u);
  const days = (new Date(status.subscription.currentPeriodEnd) - Date.now()) / 86400000;
  expect(days).toBeGreaterThan(360);

  const res = await change(request, u, standard, "MONTHLY");
  expect(res.status()).toBe(409);
  expect((await res.json()).message).toMatch(/paid until/);
});

test("monthly to yearly is an upgrade", async ({ request }) => {
  const u = await makeBuyer(request, "pc-toyear");
  await buy(request, u, basic);
  expect((await (await change(request, u, basic, "YEARLY")).json()).data).toMatchObject({ kind: "upgrade", dueToday: 180 });
  expect(await credits(u.id)).toEqual({ total: 12000, plan: 12000 });
});

test("cancel keeps the plan until the period ends; resume undoes it", async ({ request }) => {
  const u = await makeBuyer(request, "pc-cancel", 50);
  const { subscription } = await buy(request, u, basic);
  expect((await post(request, u, "cancel-subscription")).ok()).toBeTruthy();
  expect((await planStatus(request, u)).subscription.cancelAtPeriodEnd).toBe(true);
  expect(await credits(u.id)).toEqual({ total: 1050, plan: 1000 });

  expect((await post(request, u, "resume-subscription")).ok()).toBeTruthy();
  expect((await planStatus(request, u)).subscription.cancelAtPeriodEnd).toBe(false);

  await post(request, u, "cancel-subscription");
  await renew(subscription); // the period ends, so Stripe ends the subscription
  await endPeriodLocally(u.id);
  expect((await planStatus(request, u)).hasActiveSubscription).toBe(false);
  expect(await credits(u.id)).toEqual({ total: 50, plan: 0 });

  // And they can come back
  await buy(request, u, standard);
  expect(await credits(u.id)).toEqual({ total: 3050, plan: 3000 });
});

test("a second checkout is refused, and an old open one is closed", async ({ request }) => {
  const u = await makeBuyer(request, "pc-second");
  const first = (await (await checkout(request, u, basic)).json()).data.sessionId;
  const second = (await (await checkout(request, u, standard)).json()).data.sessionId;
  await expect(pay(first)).rejects.toThrow(/not open/);
  await pay(second);

  // Paid, but the success page never opened: the next visit repairs it
  const status = await planStatus(request, u);
  expect(status.subscription.name).toBe("Change Standard");
  expect(await credits(u.id)).toEqual({ total: 3000, plan: 3000 });

  const third = await checkout(request, u, basic);
  expect(third.status()).toBe(409);
  expect((await third.json()).useChangePlan).toBe(true);
});

test("credits carry over only at the same plan's renewal, when the plan allows it", async ({ request }) => {
  const plan = await makePlan("Change Carry", { tokens: 1000, monthly: 15, carryOver: true });
  const u = await makeBuyer(request, "pc-carry");
  const { subscription } = await buy(request, u, plan);
  await spend(u.id, 300);
  await renew(subscription);
  await endPeriodLocally(u.id);
  await planStatus(request, u);
  expect(await credits(u.id)).toEqual({ total: 1700, plan: 1700 });
  await change(request, u, standard);
  expect(await credits(u.id)).toEqual({ total: 3000, plan: 3000 });
});

test("a plan only opens its own models", async ({ request }) => {
  const u = await makeBuyer(request, "pc-models");
  const names = async () =>
    (await (await request.get(api("ai/models"), { headers: bearer(u.token) })).json()).data.models.map((m) => m.name).sort();
  await buy(request, u, basic);
  expect(await names()).toEqual(["MockGPT"]);
  await change(request, u, standard);
  expect(await names()).toEqual(["MockClaude", "MockGPT"]);
});

test("a chat spends plan credits before bonus credits", async ({ request }) => {
  const u = await makeBuyer(request, "pc-order", 50);
  await buy(request, u, basic);
  await chat(request, u.token, u.id, "hello there", { models: ["MockGPT"] });
  const { total, plan } = await credits(u.id);
  expect(plan).toBeLessThan(1000);
  expect(total - plan).toBeCloseTo(50, 6);
  const [record] = await sql(
    `SELECT "tokensCharged"::float AS charged, "planCreditsCharged"::float AS plan FROM "ModelUsageRecord" WHERE "userId" = $1`, [u.id]);
  expect(record.plan).toBeCloseTo(record.charged, 9);
});

test("the card page opens for a customer, and nobody can touch another user's plan", async ({ request }) => {
  const u = await makeBuyer(request, "pc-portal");
  expect((await post(request, u, "billing-portal")).status()).toBe(404);
  const { customer } = await buy(request, u, basic);
  expect((await (await post(request, u, "billing-portal")).json()).data.url).toContain(customer);

  const other = await makeBuyer(request, "pc-thief");
  for (const path of ["cancel-subscription", "resume-subscription", "billing-portal"]) {
    expect((await post(request, { id: u.id, token: other.token }, path)).status()).toBe(403);
  }
  expect((await change(request, { id: u.id, token: other.token }, standard)).status()).toBe(403);
});

test("an admin can't give a plan to someone who is paying for one", async ({ request }) => {
  const u = await makeBuyer(request, "pc-admin");
  await buy(request, u, basic);
  const admin = await loginApi(request, "admin");
  const res = await request.post(api("subscriptions/assign-sub"), {
    headers: bearer(admin.token), data: { userId: u.id, subscriptionId: standard },
  });
  expect(res.status()).toBe(409);
  expect((await activePlans(u.id)).map((p) => p.name)).toEqual(["Change Basic"]);
});
