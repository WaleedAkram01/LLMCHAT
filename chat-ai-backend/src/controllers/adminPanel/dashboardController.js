// Admin dashboard numbers and per-user management (credits, ban, usage)
import prisma from "../../config/prisma.js";
import logger from "../../utils/logger.js";

const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

// GET /admin/dashboard
export async function getDashboard(req, res) {
  try {
    const weekAgo = daysAgo(7);
    const users = { role: { not: "admin" }, softDeleted: false };

    const [
      totalUsers,
      newUsers,
      bannedUsers,
      totalAnswers,
      answersThisWeek,
      usageByModel,
      revenue,
      revenueThisWeek,
      guestTotals,
      models,
      daily,
      newestUsers,
      topUsers,
    ] = await Promise.all([
      prisma.user.count({ where: users }),
      prisma.user.count({ where: { ...users, createdAt: { gte: weekAgo } } }),
      prisma.user.count({ where: { ...users, isBanned: true } }),
      prisma.modelUsageRecord.count(),
      prisma.modelUsageRecord.count({ where: { createdAt: { gte: weekAgo } } }),
      prisma.modelUsageRecord.groupBy({
        by: ["aiModelId"],
        _count: { _all: true },
        _sum: { tokensCharged: true, inputCost: true, outputCost: true, inputTokens: true, outputTokens: true },
      }),
      // Plans given by an admin are $0 "manual" rows: not payments
      prisma.transaction.aggregate({ where: { amount: { gt: 0 } }, _sum: { amount: true }, _count: { _all: true } }),
      prisma.transaction.aggregate({
        where: { purchasedAt: { gte: weekAgo } },
        _sum: { amount: true },
      }),
      prisma.guestUsage.aggregate({ _sum: { count: true }, _count: { _all: true } }),
      prisma.aiModel.findMany({ select: { id: true, name: true, isAvailable: true } }),
      prisma.$queryRaw`
        SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS day,
               COUNT(*)::int AS answers,
               COALESCE(SUM("tokensCharged"), 0)::float AS credits
        FROM "ModelUsageRecord"
        WHERE "createdAt" >= ${daysAgo(14)}
        GROUP BY 1 ORDER BY 1`,
      prisma.user.findMany({
        where: users,
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { id: true, name: true, email: true, createdAt: true },
      }),
      prisma.$queryRaw`
        SELECT u.id, u.name, u.email, COUNT(*)::int AS answers,
               COALESCE(SUM(r."tokensCharged"), 0)::float AS credits
        FROM "ModelUsageRecord" r
        JOIN "User" u ON u.id = r."userId"
        WHERE u.role <> 'admin' AND u."softDeleted" = false
        GROUP BY u.id ORDER BY answers DESC LIMIT 5`,
    ]);

    const modelName = Object.fromEntries(models.map((m) => [m.id, m.name]));
    const perModel = usageByModel
      .map((row) => ({
        model: modelName[row.aiModelId] || `#${row.aiModelId}`,
        calls: row._count._all,
        creditsCharged: row._sum.tokensCharged || 0,
        // What the providers charged us (before our margin)
        providerCostUsd: (row._sum.inputCost || 0) + (row._sum.outputCost || 0),
        inputTokens: row._sum.inputTokens || 0,
        outputTokens: row._sum.outputTokens || 0,
      }))
      .sort((a, b) => b.calls - a.calls);

    return res.status(200).json({
      status: true,
      data: {
        users: { total: totalUsers, newThisWeek: newUsers, banned: bannedUsers },
        answers: { total: totalAnswers, thisWeek: answersThisWeek },
        revenue: {
          totalUsd: revenue._sum.amount || 0,
          thisWeekUsd: revenueThisWeek._sum.amount || 0,
          payments: revenue._count._all,
        },
        guests: { messages: guestTotals._sum.count || 0, guestDays: guestTotals._count._all },
        models: {
          enabled: models.filter((m) => m.isAvailable).length,
          total: models.length,
        },
        perModel,
        daily,
        newestUsers,
        topUsers,
      },
    });
  } catch (error) {
    logger.error("Error building dashboard:", error);
    return res.status(500).json({ status: false, message: "Could not load the dashboard" });
  }
}

const findUser = (userId) =>
  prisma.user.findFirst({
    where: { id: parseInt(userId), role: { not: "admin" } },
    select: { id: true, name: true, email: true, totalTokens: true, isBanned: true },
  });

// PUT /admin/user/:userId/credits  { amount } adds (or with a minus, removes) credits
export async function adjustCredits(req, res) {
  try {
    const user = await findUser(req.params.userId);
    if (!user) return res.status(404).json({ status: false, message: "User not found" });

    const { amount } = req.body;
    // Never below zero. Given credits are not plan credits, so they survive a
    // renewal. Done in one query, so a chat charged at the same moment counts.
    const [updated] = await prisma.$queryRaw`
      UPDATE "User"
         SET "totalTokens" = GREATEST("totalTokens" + ${amount}::float, 0),
             "planCredits" = LEAST("planCredits", GREATEST("totalTokens" + ${amount}::float, 0)),
             "updatedAt" = NOW()
       WHERE id = ${user.id}
      RETURNING id, "totalTokens"`;
    logger.info(
      `Admin ${req.user.id} changed credits of user ${user.id} by ${amount} (now ${updated.totalTokens})`
    );
    return res.status(200).json({
      status: true,
      message: "Credits updated",
      data: updated,
    });
  } catch (error) {
    logger.error("Error adjusting credits:", error);
    return res.status(500).json({ status: false, message: "Could not update credits" });
  }
}

// PUT /admin/user/:userId/ban  { banned: true|false }
export async function setBanned(req, res) {
  try {
    const user = await findUser(req.params.userId);
    if (!user) return res.status(404).json({ status: false, message: "User not found" });

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { isBanned: req.body.banned },
      select: { id: true, isBanned: true },
    });
    logger.info(`Admin ${req.user.id} set banned=${updated.isBanned} for user ${user.id}`);
    return res.status(200).json({
      status: true,
      message: updated.isBanned ? "User banned" : "User unbanned",
      data: updated,
    });
  } catch (error) {
    logger.error("Error changing ban:", error);
    return res.status(500).json({ status: false, message: "Could not update the user" });
  }
}

// GET /admin/user/:userId/usage: credits used per model, and the last payments
export async function getUserUsage(req, res) {
  try {
    const user = await findUser(req.params.userId);
    if (!user) return res.status(404).json({ status: false, message: "User not found" });

    const [byModel, transactions] = await Promise.all([
      prisma.$queryRaw`
        SELECT m.name AS model, COUNT(*)::int AS calls,
               COALESCE(SUM(u."tokensCharged"), 0)::float AS credits,
               MAX(u."createdAt") AS "lastUsed"
        FROM "ModelUsageRecord" u
        JOIN "AiModel" m ON m.id = u."aiModelId"
        WHERE u."userId" = ${user.id}
        GROUP BY m.name ORDER BY calls DESC`,
      prisma.transaction.findMany({
        where: { userId: user.id },
        orderBy: { purchasedAt: "desc" },
        take: 10,
        select: { subscriptionName: true, amount: true, tokens: true, purchasedAt: true, status: true },
      }),
    ]);

    return res.status(200).json({ status: true, data: { user, byModel, transactions } });
  } catch (error) {
    logger.error("Error loading user usage:", error);
    return res.status(500).json({ status: false, message: "Could not load usage" });
  }
}
