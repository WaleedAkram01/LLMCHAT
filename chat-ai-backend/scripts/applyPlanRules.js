// One-time change to the plan rules of January 2027 (PROJECT_AUDIT, section 9):
//  - adds the two new models and sets every plan's models and credits;
//  - one running Stripe subscription per user: older duplicates are cancelled;
//  - fills User.planCredits for users who existed before that column.
// Shows what it would do. Nothing is written without --apply.
//   node scripts/applyPlanRules.js [--apply] [--credits-only]
// --credits-only: only the last step. Run it once right after deploying the
// new backend, because the old one did not keep planCredits up to date.
// Later runs would turn credits given by an admin into plan credits.
import fs from "node:fs";
import "../src/config/env.js";
import prisma from "../src/config/prisma.js";
import { stripe } from "../src/config/stripe.js";
import { creditsFor } from "../src/services/planCredits.js";

const apply = process.argv.includes("--apply");
const creditsOnly = process.argv.includes("--credits-only");
const backupDir = process.env.BACKUP_DIR;

// Prices per 1M tokens from https://docs.mistral.ai/inference/pricing (2027-01-02)
const NEW_MODELS = [
  { name: "GLM-5.3-Flash", model: "zai-glm-5-3-flash", inputCostPer1MTokens: 0.15, outputCostPer1MTokens: 0.5 },
  { name: "Mistral-5-Flash", model: "mistral-5-flash", inputCostPer1MTokens: 0.21, outputCostPer1MTokens: 0.6 },
];
const FREE = ["Groq", "GPT-OSS-120B", "Qwen3", "Mistral"];
const PAID = [...FREE, ...NEW_MODELS.map((m) => m.name)];
const PLANS = [
  { where: { isTrialPlan: true }, models: FREE, data: { tokens: 100_000, carryOverTokens: false } },
  { where: { name: "Basic Plan" }, models: PAID, data: { tokens: 1_000_000, carryOverTokens: false } },
  { where: { name: "Standard Plan" }, models: PAID, data: { tokens: 3_000_000, carryOverTokens: false } },
];

const act = async (text, work) => {
  console.log(`${apply ? "DONE " : "WOULD"} ${text}`);
  if (apply) await work();
};

try {
  if (apply && backupDir) {
    const backup = {
      users: await prisma.$queryRaw`SELECT id, "totalTokens", "tokensEarned", "planCredits" FROM "User"`,
      plans: await prisma.subscription.findMany({ include: { aiModels: true } }),
      userSubscriptions: await prisma.userSubscription.findMany(),
    };
    const file = `${backupDir}/plan-rules-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    fs.writeFileSync(file, JSON.stringify(backup, null, 2));
    console.log(`Old values saved in ${file}`);
  }

  if (!creditsOnly) {
    const mistral = await prisma.aiModel.findUniqueOrThrow({ where: { name: "Mistral" } });
    for (const model of NEW_MODELS) {
      if (await prisma.aiModel.findUnique({ where: { name: model.name } })) continue;
      await act(`add model ${model.name} (${model.model}) with the Mistral key`, () =>
        prisma.aiModel.create({
          data: { ...model, key: mistral.key, url: mistral.url, marginMultiplier: mistral.marginMultiplier },
        })
      );
    }

    for (const { where, models, data } of PLANS) {
      const plan = await prisma.subscription.findFirstOrThrow({ where });
      await act(`set ${plan.name}: ${data.tokens} credits, ${models.length} models (${models.join(", ")})`, async () => {
        const rows = await prisma.aiModel.findMany({ where: { name: { in: models } } });
        if (rows.length !== models.length) throw new Error(`Missing a model for ${plan.name}`);
        await prisma.$transaction([
          prisma.subscription.update({ where: { id: plan.id }, data }),
          prisma.subscriptionAiModel.deleteMany({ where: { subscriptionId: plan.id } }),
          prisma.subscriptionAiModel.createMany({
            data: rows.map((m) => ({ subscriptionId: plan.id, aiModelId: m.id })),
          }),
        ]);
      });
    }
  }

  // Users who had more than one running subscription, with the plan they keep
  const keptPlan = new Map();
  if (!creditsOnly) {
    const customers = await prisma.user.findMany({
      where: { stripeCustomerId: { not: null } },
      select: { id: true, stripeCustomerId: true },
    });
    for (const user of customers) {
      const { data } = await stripe.subscriptions.list({ customer: user.stripeCustomerId, limit: 100 });
      const [keep, ...extra] = data.sort((a, b) => b.created - a.created);
      if (extra.length === 0) continue;
      const row = await prisma.userSubscription.findFirst({
        where: { userId: user.id, stripeSubscriptionId: keep.id },
        include: { subscription: true },
      });
      if (!row) {
        console.log(`SKIP  user ${user.id}: newest subscription ${keep.id} is not in our database`);
        continue;
      }
      keptPlan.set(user.id, row);
      for (const sub of extra) {
        await act(`cancel ${sub.id} of user ${user.id} (keeps ${row.subscription.name}, ${keep.id})`, async () => {
          await prisma.userSubscription.updateMany({
            where: { userId: user.id, stripeSubscriptionId: sub.id },
            data: { active: false, stripeSubscriptionStatus: "canceled" },
          });
          await stripe.subscriptions.cancel(sub.id);
        });
      }
    }
  }

  const users = await prisma.user.findMany({
    where: { role: { not: "admin" } },
    select: { id: true, totalTokens: true, tokensEarned: true, planCredits: true },
  });
  for (const user of users) {
    const bonus = Math.min(user.tokensEarned, user.totalTokens);
    let planCredits = user.totalTokens - bonus;
    const kept = keptPlan.get(user.id);
    if (kept) {
      const plan = await prisma.subscription.findUnique({ where: { id: kept.subscriptionId } });
      const standard = PLANS.find((p) => p.where.name === plan.name);
      planCredits = Math.min(planCredits, creditsFor({ tokens: standard?.data.tokens ?? plan.tokens }, kept.renewalType));
    }
    const totalTokens = planCredits + bonus;
    if (planCredits === user.planCredits && totalTokens === user.totalTokens) continue;
    await act(
      `user ${user.id}: balance ${user.totalTokens} -> ${totalTokens}, of which plan ${planCredits}, bonus ${bonus}`,
      () => prisma.user.update({ where: { id: user.id }, data: { planCredits, totalTokens } })
    );
  }
  if (!apply) console.log("\nNothing was changed. Add --apply to do it.");
} finally {
  await prisma.$disconnect();
}
