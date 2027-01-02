// Creates the rows the app cannot work without, only if they are missing:
//  - an active TokenPricing row (without it every chat fails with a 500)
//  - a trial Subscription plan (without it new users get 0 credits)
// Safe to run any number of times: it never changes rows that already exist.
// Usage: node scripts/seedDefaults.js
import "../src/config/env.js";
import prisma from "../src/config/prisma.js";

// With margin 2, 100,000 credits stand for $1 of real AI cost, so a plan
// can never cost more than its credits ÷ 100,000 dollars (PROJECT_AUDIT BILL-6)
const DEFAULT_CREDITS_PER_DOLLAR = 50000;
const TRIAL_MODELS = 4;
const TRIAL = {
  name: "Free Trial",
  description: "Free credits to try the app",
  tokens: 100000,
  durationDays: 30,
};

try {
  const pricing = await prisma.tokenPricing.findFirst({ where: { isActive: true } });
  if (pricing) {
    console.log(`TokenPricing: ok (${pricing.creditsPerDollar} credits per $1)`);
  } else {
    await prisma.tokenPricing.create({
      data: { creditsPerDollar: DEFAULT_CREDITS_PER_DOLLAR, isActive: true },
    });
    console.log(`TokenPricing: created (${DEFAULT_CREDITS_PER_DOLLAR} credits per $1)`);
  }

  const trial = await prisma.subscription.findFirst({ where: { isTrialPlan: true } });
  if (trial) {
    console.log(`Trial plan: ok ("${trial.name}", ${trial.tokens} credits, ${trial.durationDays ?? "-"} days)`);
  } else {
    // The first few enabled models. The admin panel can change them.
    const models = await prisma.aiModel.findMany({
      where: { isAvailable: true },
      orderBy: { id: "asc" },
      take: TRIAL_MODELS,
      select: { id: true },
    });
    await prisma.subscription.create({
      data: {
        ...TRIAL,
        isTrialPlan: true,
        isVisible: false,
        planType: "TRIAL",
        renewalType: "NONE",
        aiModels: { create: models.map((m) => ({ aiModelId: m.id })) },
      },
    });
    console.log(`Trial plan: created ("${TRIAL.name}", ${TRIAL.tokens} credits, ${TRIAL.durationDays} days)`);
  }
} finally {
  await prisma.$disconnect();
}
