// Everything between our plans and Stripe subscriptions.
//
// syncSubscription() is the one way a payment turns into a plan. The success
// page, the webhook and the "is this plan still paid?" check all call it. It
// asks Stripe for the current state, so events may arrive late, twice, or
// never, and the result is the same.
import prisma from "../config/prisma.js";
import { stripe } from "../config/stripe.js";
import stripeHelper from "../utils/stripeHelper.js";
import { sendInvoiceEmail } from "./emailService.js";
import { creditsFor, endPlan, grantPlan, priceFor } from "./planCredits.js";
import logger from "../utils/logger.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// Stripe charges a renewal about an hour after the period ends and retries a
// failed card for some days. The user keeps the plan for this long meanwhile.
const GRACE_MS = 3 * DAY_MS;

const RUNNING = ["active", "trialing", "past_due"];
// Invoices that pay for a plan period
const PLAN_INVOICES = ["subscription_create", "subscription_cycle", "subscription_update"];

// An error with a message the user may see
export class BillingError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const idOf = (value) => (value && typeof value === "object" ? value.id : value) ?? null;
const isMissing = (error) => error?.code === "resource_missing";

// The subscription an invoice belongs to (older API versions put it on the
// invoice itself)
export const invoiceSubscriptionId = (invoice) =>
  idOf(invoice.parent?.subscription_details?.subscription ?? invoice.subscription);

// The line that pays for the plan. An upgrade invoice also has a minus line
// for the unused credits.
const planLine = (invoice) =>
  (invoice.lines?.data || []).find(
    (line) => line.parent?.type === "subscription_item_details"
  );

const planForLine = async (line) => {
  const details = line?.pricing?.price_details;
  if (!details) return null;
  const plan = await prisma.subscription.findFirst({
    where: {
      OR: [
        { stripePriceIdMonthly: details.price },
        { stripePriceIdYearly: details.price },
        // A subscriber can still be on a price from before a price change
        ...(details.product ? [{ stripeProductId: idOf(details.product) }] : []),
      ],
    },
  });
  if (!plan) return null;
  const days = (line.period.end - line.period.start) / 86400;
  const renewalType =
    details.price === plan.stripePriceIdYearly
      ? "YEARLY"
      : details.price === plan.stripePriceIdMonthly
      ? "MONTHLY"
      : days > 60
      ? "YEARLY"
      : "MONTHLY";
  return { plan, renewalType };
};

// Payments made before 2027 are stored under the checkout session's id
const creditedUnderOldReference = async (subscriptionId) => {
  const sessions = await stripe.checkout.sessions.list({ subscription: subscriptionId, limit: 5 });
  const refs = sessions.data.flatMap((s) => [s.id, idOf(s.payment_intent)]).filter(Boolean);
  if (refs.length === 0) return null;
  return prisma.transaction.findFirst({ where: { paymentIntentId: { in: refs } } });
};

// Brings our records in line with one Stripe subscription. Returns
// { transaction, granted } for its latest paid invoice, or null when it has
// nothing to do with this app.
export async function syncSubscription(stripeSubscriptionId) {
  const sub = await stripe.subscriptions.retrieve(stripeSubscriptionId, {
    expand: ["latest_invoice"],
  });
  const user = await prisma.user.findFirst({ where: { stripeCustomerId: idOf(sub.customer) } });
  if (!user) return null;

  const invoice = sub.latest_invoice;
  let result = null;

  if (
    invoice?.status === "paid" &&
    PLAN_INVOICES.includes(invoice.billing_reason) &&
    RUNNING.includes(sub.status)
  ) {
    const line = planLine(invoice);
    const match = await planForLine(line);
    if (!match) {
      logger.error(`Invoice ${invoice.id} was paid for a price that no plan uses`);
      return null;
    }
    const known = await prisma.transaction.findUnique({ where: { paymentIntentId: invoice.id } });
    const old =
      !known && invoice.billing_reason === "subscription_create"
        ? await creditedUnderOldReference(sub.id)
        : null;

    if (known || old) {
      result = { granted: false, transaction: known || old };
    } else {
      const periodEnd = new Date(line.period.end * 1000);
      result = await grantPlan({
        userId: user.id,
        plan: match.plan,
        renewalType: match.renewalType,
        payment: { ref: invoice.id, amount: (invoice.amount_paid || 0) / 100 },
        fields: {
          stripeSubscriptionId: sub.id,
          stripeSubscriptionStatus: sub.status,
          cancelAtPeriodEnd: !!sub.cancel_at_period_end,
          currentPeriodEnd: periodEnd,
          expiresAt: new Date(periodEnd.getTime() + GRACE_MS),
        },
      });
      if (result.granted) {
        logger.info(
          `User ${user.id}: ${match.plan.name} (${match.renewalType}), ${result.transaction.tokens} credits for invoice ${invoice.id}`
        );
        await cancelOtherSubscriptions(sub);
        // Not awaited: a slow mail server must not hold up the plan
        sendInvoiceEmail(user, result.transaction, match.plan).catch((error) =>
          logger.error("Failed to send invoice email:", error.message)
        );
      }
    }
  }

  const row = await prisma.userSubscription.findFirst({
    where: { userId: user.id, stripeSubscriptionId: sub.id },
  });
  if (row) {
    if (RUNNING.includes(sub.status)) {
      await prisma.userSubscription.update({
        where: { id: row.id },
        data: {
          stripeSubscriptionStatus: sub.status,
          cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        },
      });
    } else if (row.active || row.stripeSubscriptionStatus !== sub.status) {
      await endPlan(row.id, sub.status);
    }
  }
  return result;
}

// One user, one subscription: anything else still running would bill them
// twice
async function cancelOtherSubscriptions(keep) {
  const { data } = await stripe.subscriptions.list({ customer: idOf(keep.customer), limit: 100 });
  for (const other of data) {
    if (other.id === keep.id || !RUNNING.includes(other.status)) continue;
    // A newer one wins; its own sync will cancel this one
    if (other.created > keep.created) continue;
    try {
      await stripe.subscriptions.cancel(other.id);
      logger.warn(`Cancelled extra subscription ${other.id}; ${keep.id} replaced it`);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
}

// Finds the customer's running subscription in Stripe and applies it. Also
// repairs a payment whose success page was never opened.
export async function syncCustomer(user) {
  if (!user.stripeCustomerId) return null;
  let list;
  try {
    list = await stripe.subscriptions.list({ customer: user.stripeCustomerId, limit: 100 });
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const running = list.data
    .filter((s) => RUNNING.includes(s.status))
    .sort((a, b) => b.created - a.created);
  const current = running.find((s) => s.status !== "past_due") ?? running[0] ?? null;
  if (current) await syncSubscription(current.id);

  // A plan we still show as active, but that Stripe has ended
  const rows = await prisma.userSubscription.findMany({
    where: { userId: user.id, active: true, stripeSubscriptionId: { not: null } },
  });
  for (const row of rows) {
    if (list.data.some((s) => s.id === row.stripeSubscriptionId)) continue;
    try {
      await syncSubscription(row.stripeSubscriptionId);
    } catch (error) {
      if (!isMissing(error)) throw error;
      await endPlan(row.id);
    }
  }
  return current;
}

// Works without webhooks too: once a period is over, ask Stripe (at most once
// a minute per subscription) whether it was renewed or ended.
const lastChecked = new Map();
export async function refreshIfPeriodOver(userSubscription) {
  const { stripeSubscriptionId: id, currentPeriodEnd } = userSubscription;
  if (!id || !currentPeriodEnd || currentPeriodEnd > new Date()) return false;
  if (Date.now() - (lastChecked.get(id) ?? 0) < 60_000) return false;
  if (lastChecked.size > 5000) lastChecked.clear();
  lastChecked.set(id, Date.now());
  try {
    await syncSubscription(id);
    return true;
  } catch (error) {
    if (isMissing(error)) {
      await endPlan(userSubscription.id);
      return true;
    }
    logger.error(`Could not check subscription ${id}:`, error.message);
    return false;
  }
}

// ---------------------------------------------------------------- customer

export async function getOrCreateCustomer(user) {
  if (user.stripeCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(user.stripeCustomerId);
      if (!customer.deleted) return customer.id;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name || "User",
    metadata: { userId: String(user.id) },
  });
  await prisma.user.update({
    where: { id: user.id },
    data: { stripeCustomerId: customer.id },
  });
  return customer.id;
}

// The plan's Stripe price, created or replaced if it is missing or the plan's
// price has changed
export async function ensurePrice(plan, renewalType) {
  const field = renewalType === "YEARLY" ? "stripePriceIdYearly" : "stripePriceIdMonthly";
  const wanted = Math.round(priceFor(plan, renewalType) * 100);
  if (wanted <= 0) {
    throw new BillingError(400, `${plan.name} has no ${renewalType.toLowerCase()} price.`);
  }
  if (plan[field]) {
    try {
      const price = await stripe.prices.retrieve(plan[field]);
      if (price.active && price.unit_amount === wanted) return price.id;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  await stripeHelper.syncSubscriptionToStripe(plan);
  const fresh = await prisma.subscription.findUnique({ where: { id: plan.id } });
  if (!fresh[field]) throw new Error(`No Stripe price for plan ${plan.id} ${renewalType}`);
  return fresh[field];
}

// A second open payment page could be paid after the first one
export async function expireOpenCheckouts(customerId) {
  const open = await stripe.checkout.sessions.list({
    customer: customerId,
    status: "open",
    limit: 20,
  });
  for (const session of open.data) {
    await stripe.checkout.sessions.expire(session.id).catch((error) =>
      logger.warn(`Could not expire checkout ${session.id}: ${error.message}`)
    );
  }
}

// ------------------------------------------------------------ plan changes

// The user's running paid plan, or null (trial, admin-given or no plan)
export const runningPaidPlan = (userId) =>
  prisma.userSubscription.findFirst({
    where: {
      userId,
      active: true,
      stripeSubscriptionId: { not: null },
      stripeSubscriptionStatus: { in: RUNNING },
    },
    include: { subscription: true },
  });

const showDate = (date) =>
  date
    ? date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
    : "the end of the period";

// What happens if the user picks this plan now. Used by the confirm box and
// again by the change itself, so they always agree.
// kind: checkout | upgrade | downgrade | keep
export async function quoteChange(user, planId, renewalType) {
  const plan = await prisma.subscription.findUnique({ where: { id: planId } });
  if (!plan || plan.isTrialPlan || !plan.isVisible) {
    throw new BillingError(404, "This plan is not available.");
  }
  const price = priceFor(plan, renewalType);
  if (!(price > 0)) {
    throw new BillingError(400, `${plan.name} has no ${renewalType.toLowerCase()} price.`);
  }
  const quote = {
    planId: plan.id,
    planName: plan.name,
    renewalType,
    price,
    credits: creditsFor(plan, renewalType),
  };

  const row = await runningPaidPlan(user.id);
  if (!row) return { ...quote, kind: "checkout", dueToday: price, plan };

  const current = row.subscription;
  const currentPrice = priceFor(current, row.renewalType);
  const base = {
    ...quote,
    currentPlanName: current.name,
    effectiveAt: row.currentPeriodEnd,
    plan,
    row,
  };

  if (row.stripeSubscriptionStatus === "past_due") {
    throw new BillingError(
      409,
      "Your last payment failed. Update your card first, then change the plan."
    );
  }
  if (current.id === plan.id && row.renewalType === renewalType) {
    if (row.pendingSubscriptionId) return { ...base, kind: "keep", dueToday: 0 };
    throw new BillingError(400, `You are already on ${plan.name}.`);
  }
  if (row.renewalType === "YEARLY" && renewalType === "MONTHLY") {
    throw new BillingError(
      409,
      `Your yearly plan is paid until ${showDate(row.currentPeriodEnd)}. Cancel the renewal, and pick a monthly plan after that date.`
    );
  }

  if (price > currentPrice) {
    // The unused credits are taken off the new price. By credits, not by
    // days: someone who already spent them all gets nothing back.
    const granted = creditsFor(current, row.renewalType);
    const unused = granted > 0 ? Math.min(Math.max(user.planCredits, 0) / granted, 1) : 0;
    const discount = Math.min(Math.round(currentPrice * unused), Math.floor(price));
    return {
      ...base,
      kind: "upgrade",
      discount,
      dueToday: Math.round((price - discount) * 100) / 100,
      bonusCredits: Math.max(user.totalTokens - user.planCredits, 0),
    };
  }
  return { ...base, kind: "downgrade", dueToday: 0 };
}

// Two clicks must not charge twice. One server process, so memory is enough.
const changing = new Set();

export async function changePlan(userId, planId, renewalType) {
  if (changing.has(userId)) {
    throw new BillingError(409, "Your plan is already being changed. Please wait a moment.");
  }
  changing.add(userId);
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    const quote = await quoteChange(user, planId, renewalType);
    if (quote.kind === "checkout") {
      throw new BillingError(409, "You have no running paid plan. Use checkout instead.", {
        useCheckout: true,
      });
    }

    const { row, plan } = quote;
    const sub = await stripe.subscriptions.retrieve(row.stripeSubscriptionId);
    const items = [
      { id: sub.items.data[0].id, price: await ensurePrice(plan, renewalType) },
    ];

    if (quote.kind !== "upgrade") {
      // Nothing is charged now; the next renewal uses this price
      await stripe.subscriptions.update(sub.id, { items, proration_behavior: "none" });
      await prisma.userSubscription.update({
        where: { id: row.id },
        data: { pendingSubscriptionId: quote.kind === "keep" ? null : plan.id },
      });
      return quote;
    }

    await chargeUpgrade(sub, items, quote);
    try {
      await syncSubscription(sub.id);
    } catch (error) {
      // Paid. The webhook or the next page load adds the credits.
      logger.error(`Upgrade of user ${userId} was paid but not applied yet:`, error);
      quote.delayed = true;
    }
    return quote;
  } finally {
    changing.delete(userId);
  }
}

// Starts a new period today at the new price, minus the unused credits. If
// the card is refused, Stripe changes nothing.
async function chargeUpgrade(sub, items, quote) {
  const customer = idOf(sub.customer);
  // Left over if the server stopped halfway through an earlier try
  const pending = await stripe.invoiceItems.list({ customer, pending: true, limit: 100 });
  for (const item of pending.data) {
    if (item.metadata?.kind === "unused_credits") await stripe.invoiceItems.del(item.id);
  }

  const discountItem =
    quote.discount > 0
      ? await stripe.invoiceItems.create({
          customer,
          subscription: sub.id,
          amount: -quote.discount * 100,
          currency: "usd",
          description: `Unused ${quote.currentPlanName} credits`,
          metadata: { kind: "unused_credits" },
        })
      : null;
  try {
    await stripe.subscriptions.update(sub.id, {
      items,
      proration_behavior: "none",
      billing_cycle_anchor: "now",
      payment_behavior: "error_if_incomplete",
      cancel_at_period_end: false,
    });
  } catch (error) {
    if (discountItem) {
      await stripe.invoiceItems.del(discountItem.id).catch((e) =>
        logger.error(`Could not remove invoice item ${discountItem.id}:`, e.message)
      );
    }
    if (error.type === "StripeCardError" || error.statusCode === 402) {
      throw new BillingError(
        422,
        `The payment did not go through: ${error.message} Your plan has not changed. Use "Manage card" to add another card.`
      );
    }
    throw error;
  }
}

// Cancel keeps the plan until the end of the paid period; resume undoes it
export async function setCancelAtPeriodEnd(userId, cancel) {
  const row = await runningPaidPlan(userId);
  if (!row) throw new BillingError(404, "You have no running paid plan.");
  const sub = await stripe.subscriptions.update(row.stripeSubscriptionId, {
    cancel_at_period_end: cancel,
  });
  return prisma.userSubscription.update({
    where: { id: row.id },
    data: { cancelAtPeriodEnd: !!sub.cancel_at_period_end, stripeSubscriptionStatus: sub.status },
  });
}

// Stripe's own page for the card and invoices. Plan changes stay in our app,
// where the credit rules are applied.
export async function billingPortalUrl(user) {
  if (!user.stripeCustomerId) {
    throw new BillingError(404, "You have no payments yet.");
  }
  const configurations = await stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  });
  const ours =
    configurations.data.find((c) => c.metadata?.app === "llmchat") ??
    (await stripe.billingPortal.configurations.create({
      metadata: { app: "llmchat" },
      features: {
        payment_method_update: { enabled: true },
        invoice_history: { enabled: true },
        subscription_cancel: { enabled: false },
        subscription_update: { enabled: false },
      },
    }));
  const session = await stripe.billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    configuration: ours.id,
    return_url: `${process.env.FRONTEND_URL}/subscriptions`,
  });
  return session.url;
}
