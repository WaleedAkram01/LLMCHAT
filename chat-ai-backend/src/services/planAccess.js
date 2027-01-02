import { refreshIfPeriodOver } from "./billing.js";

// Which plan a user is on right now, and which models it lets them use.
// Used by the model list and by the chat endpoint, so the UI and the API
// follow the same rule:
// - the plan must be active and not expired;
// - a paid plan wins over the trial when the user has both;
// - a plan is limited to the models linked to it, whatever its type. A plan
//   with no linked models is not limited (otherwise it would sell nothing).
export async function getPlanAccess(prisma, userId) {
  const active = await prisma.userSubscription.findMany({
    where: { userId, active: true },
    include: {
      subscription: {
        select: {
          id: true,
          name: true,
          planType: true,
          isTrialPlan: true,
          tokens: true,
          aiModels: { select: { aiModelId: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  // The paid period is over: was it renewed? (Normally the webhook has said
  // so already.) One more look, with the answer saved.
  for (const userSubscription of active) {
    if (await refreshIfPeriodOver(userSubscription)) return getPlanAccess(prisma, userId);
  }
  const now = new Date();
  const userSubscriptions = active.filter((s) => !s.expiresAt || s.expiresAt > now);

  if (userSubscriptions.length === 0) return { plan: null, modelWhere: null };

  const current =
    userSubscriptions.find((s) => !s.subscription.isTrialPlan) ??
    userSubscriptions[0];
  const linked = current.subscription.aiModels.map((m) => m.aiModelId);
  const limited = linked.length > 0;

  return {
    plan: current.subscription,
    userSubscription: current,
    // Extra Prisma filter for aiModel queries ({} = every enabled model)
    modelWhere: limited ? { id: { in: linked } } : {},
  };
}

// Checks a chat request against the user's plan. Returns null when it may
// go ahead, or { status, body } to send back.
export async function checkPlanForChat(prisma, userId, requestedModels) {
  const access = await getPlanAccess(prisma, userId);
  if (!access.plan) {
    return {
      status: 403,
      body: {
        status: false,
        noPlan: true,
        message:
          "You don't have an active plan, or it has expired. Choose a plan to keep chatting.",
        data: null,
      },
    };
  }

  if (!Array.isArray(requestedModels) || requestedModels.length === 0) return null;
  if (!access.modelWhere.id) return null;

  const allowed = await prisma.aiModel.findMany({
    where: { name: { in: requestedModels }, ...access.modelWhere },
    select: { name: true },
  });
  const allowedNames = new Set(allowed.map((m) => m.name));
  const notIncluded = requestedModels.filter((name) => !allowedNames.has(name));
  if (notIncluded.length === 0) return null;

  return {
    status: 403,
    body: {
      status: false,
      notInPlan: notIncluded,
      message: `${notIncluded.join(", ")} ${
        notIncluded.length === 1 ? "is" : "are"
      } not included in your ${access.plan.name}. Upgrade your plan or pick another model.`,
      data: null,
    },
  };
}
