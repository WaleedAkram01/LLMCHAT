// The only place that gives a plan (and its credits) to a user.
//
// A user has one plan at a time. totalTokens is what they can spend;
// planCredits is the part of it that came from the plan. A renewal or a new
// plan replaces planCredits. Everything else in the balance (referral and
// admin credits) stays.
import prisma from "../config/prisma.js";

// A database far away (Neon) can need more than Prisma's default 5 seconds
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };
const DAY_MS = 24 * 60 * 60 * 1000;

// A yearly plan gives the whole year's credits at once
export const creditsFor = (plan, renewalType) =>
  (plan.tokens || 0) * (renewalType === "YEARLY" ? 12 : 1);

export const priceFor = (plan, renewalType) =>
  (renewalType === "YEARLY" ? plan.priceYearly : plan.priceMonthly) || 0;

// Locks the user row, so two grants or a grant and a charge can't overlap
const lockUser = async (tx, userId) => {
  const [user] = await tx.$queryRaw`
    SELECT id, "totalTokens", "planCredits" FROM "User" WHERE id = ${userId} FOR UPDATE`;
  return user ?? null;
};

const activate = async (tx, user, plan, { renewalType, credits, fields }) => {
  const current = await tx.userSubscription.findFirst({
    where: { userId: user.id, subscriptionId: plan.id, active: true },
    select: { id: true },
  });
  const carried = plan.carryOverTokens && current ? user.planCredits : 0;
  const planCredits = credits + carried;

  await tx.userSubscription.updateMany({
    where: { userId: user.id, active: true, subscriptionId: { not: plan.id } },
    data: { active: false, pendingSubscriptionId: null },
  });
  const data = {
    active: true,
    renewalType,
    cancelAtPeriodEnd: false,
    pendingSubscriptionId: null,
    stripeSubscriptionId: null,
    stripeSubscriptionStatus: null,
    ...fields,
  };
  const userSubscription = await tx.userSubscription.upsert({
    where: { userId_subscriptionId: { userId: user.id, subscriptionId: plan.id } },
    create: { userId: user.id, subscriptionId: plan.id, ...data },
    update: data,
  });
  await tx.user.update({
    where: { id: user.id },
    data: {
      totalTokens: Math.max(user.totalTokens - user.planCredits, 0) + planCredits,
      planCredits,
    },
  });
  return userSubscription;
};

// Starts (or renews) a plan and records the payment. Safe to call any number
// of times for the same payment: only the first call gives credits.
// Returns { granted, transaction, userSubscription }.
export async function grantPlan({ userId, plan, renewalType, credits, payment, fields }) {
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user) throw new Error(`User ${userId} not found`);

    const existing = await tx.transaction.findUnique({
      where: { paymentIntentId: payment.ref },
    });
    if (existing) return { granted: false, transaction: existing };

    const amountOfCredits = credits ?? creditsFor(plan, renewalType);
    const userSubscription = await activate(tx, user, plan, {
      renewalType,
      credits: amountOfCredits,
      fields,
    });
    const transaction = await tx.transaction.create({
      data: {
        userId,
        userSubscriptionId: userSubscription.id,
        paymentIntentId: payment.ref,
        // Whole dollars (the column is an integer)
        amount: Math.round(payment.amount || 0),
        status: payment.status || "completed",
        subscriptionName: plan.name,
        tokens: amountOfCredits,
        renewalType,
      },
    });
    return { granted: true, transaction, userSubscription };
  }, TX_OPTIONS);
}

// The free trial: once per user, and never on top of a running plan.
// Returns the new subscription, or null when it was not given.
export async function grantTrial(userId) {
  const plan = await prisma.subscription.findFirst({ where: { isTrialPlan: true } });
  if (!plan) return null;

  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user) return null;
    const blocked = await tx.userSubscription.findFirst({
      where: {
        userId,
        OR: [
          { subscriptionId: plan.id },
          { active: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        ],
      },
      select: { id: true },
    });
    if (blocked) return null;

    const expiresAt = new Date(Date.now() + (plan.durationDays || 7) * DAY_MS);
    const userSubscription = await activate(tx, user, plan, {
      renewalType: "NONE",
      credits: plan.tokens,
      fields: { expiresAt, currentPeriodEnd: expiresAt },
    });
    return { ...userSubscription, subscription: plan };
  }, TX_OPTIONS);
}

// The plan is over (cancelled or never paid again): its credits go with it
export async function endPlan(userSubscriptionId, status = "canceled") {
  return prisma.$transaction(async (tx) => {
    const row = await tx.userSubscription.findUnique({ where: { id: userSubscriptionId } });
    if (!row) return false;
    const user = await lockUser(tx, row.userId);
    // Read again after the lock: a new plan may have just replaced this one
    const fresh = await tx.userSubscription.findUnique({ where: { id: userSubscriptionId } });
    if (fresh.stripeSubscriptionId !== row.stripeSubscriptionId) return false;

    await tx.userSubscription.update({
      where: { id: row.id },
      data: {
        active: false,
        stripeSubscriptionStatus: status,
        cancelAtPeriodEnd: false,
        pendingSubscriptionId: null,
      },
    });
    if (fresh.active) {
      await tx.user.update({
        where: { id: row.userId },
        data: {
          totalTokens: Math.max(user.totalTokens - user.planCredits, 0),
          planCredits: 0,
        },
      });
    }
    return true;
  }, TX_OPTIONS);
}
