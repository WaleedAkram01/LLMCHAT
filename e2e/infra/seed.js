import { createRequire } from "node:module";
import path from "node:path";
import bcrypt from "bcryptjs";
import { BACKEND_DIR, MODELS, MOCK_LLM_URL, USERS } from "./config.js";

// Use the backend's own generated Prisma client so the seed matches its schema
const requireFromBackend = createRequire(path.join(BACKEND_DIR, "package.json"));
const { PrismaClient } = requireFromBackend("@prisma/client");

export async function seed(databaseUrl) {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    const hash = (pw) => bcrypt.hash(pw, 10);

    await prisma.tokenPricing.create({ data: { creditsPerDollar: 100 } });

    const models = [];
    for (const m of MODELS) {
      models.push(
        await prisma.aiModel.create({
          data: {
            name: m.name,
            model: m.model,
            key: m.key,
            url: MOCK_LLM_URL,
            inputCostPer1MTokens: 1,
            outputCostPer1MTokens: 2,
            marginMultiplier: 2,
            // Guests may use MockGPT and MockBroken only
            guestAllowed: m.name === "MockGPT" || m.name === "MockBroken",
          },
        })
      );
    }

    const trialPlan = await prisma.subscription.create({
      data: {
        name: "Free Trial",
        description: "E2E trial plan",
        tokens: 1000,
        isTrialPlan: true,
        planType: "TRIAL",
        durationDays: 7,
        renewalType: "NONE",
        aiModels: { create: models.map((m) => ({ aiModelId: m.id })) },
      },
    });

    const proPlan = await prisma.subscription.create({
      data: {
        name: "Pro",
        description: "E2E paid plan",
        tokens: 5000,
        planType: "STANDARD",
        priceMonthly: 10,
        priceYearly: 100,
        renewalType: "MONTHLY",
        stripePriceIdMonthly: "price_e2e_monthly",
        stripeProductId: "prod_e2e",
      },
    });

    const users = {};
    for (const [key, u] of Object.entries(USERS)) {
      users[key] = await prisma.user.create({
        data: {
          name: u.name,
          email: u.email,
          password: await hash(u.password),
          emailVerified: true,
          role: key === "admin" ? "admin" : "user",
          referralCode: `REF${key.toUpperCase()}`,
          // Like a real sign-up: every normal user starts on the trial plan
          ...(key === "admin"
            ? {}
            : {
                totalTokens: trialPlan.tokens,
                planCredits: trialPlan.tokens,
                subscriptions: {
                  create: {
                    subscriptionId: trialPlan.id,
                    active: true,
                    renewalType: "NONE",
                    expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
                  },
                },
              }),
        },
      });
    }
    return { users, models, proPlan };
  } finally {
    await prisma.$disconnect();
  }
}
