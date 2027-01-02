// Guest mode: people without an account can try a few free models.
// - A guest gets a signed token holding a random guest id (no database row).
// - Each guest may send GUEST_DAILY_LIMIT messages per UTC day (admin setting).
// - One IP address may send at most IP_LIMIT_FACTOR times that, so clearing
//   the browser's storage doesn't give unlimited messages.
// - Only models an admin marked "guest allowed" (and enabled) can be used.
// - Nothing is saved as a conversation; the browser keeps the guest's history.
// - All guests together may send GUEST_TOTAL_DAILY_LIMIT messages a day, so
//   many new browsers or addresses can't run up an unlimited bill.
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import prisma from "../config/prisma.js";
import openAIService from "../services/openAIService.js";
import logger from "../utils/logger.js";
import { decryptSecret } from "../utils/secretBox.js";
import aiController from "./aiController.js";
import { GUEST_HISTORY_TOKENS, historyForModel } from "../services/usageLimits.js";

export const GUEST_LIMIT_KEY = "guestDailyLimit";
const DEFAULT_GUEST_DAILY_LIMIT = 10;
const IP_LIMIT_FACTOR = 3;
const MAX_MODELS_PER_MESSAGE = 2;
const totalDailyLimit = () => {
  const value = parseInt(process.env.GUEST_TOTAL_DAILY_LIMIT, 10);
  return Number.isInteger(value) && value >= 0 ? value : 500;
};
const TOKEN_LIFETIME = "30d";

// A separate secret, so a guest token can never pass as a user login token
const guestSecret = () => `${process.env.JWT_SECRET}:guest-mode`;
const today = () => new Date().toISOString().slice(0, 10);

export async function getGuestDailyLimit() {
  const row = await prisma.appSetting.findUnique({ where: { key: GUEST_LIMIT_KEY } });
  const value = parseInt(row?.value);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_GUEST_DAILY_LIMIT;
}

const guestModels = () =>
  prisma.aiModel.findMany({
    where: { guestAllowed: true, isAvailable: true },
    orderBy: { id: "asc" },
  });

// Reads the guest id from the X-Guest-Token header, or null if it is missing/invalid
function readGuestId(req) {
  const token = req.get("x-guest-token");
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, guestSecret());
    return typeof decoded.guestId === "string" ? decoded.guestId : null;
  } catch {
    return null;
  }
}

async function usageToday(guestId, ip) {
  const day = today();
  const [mine, ipRows] = await Promise.all([
    guestId
      ? prisma.guestUsage.findUnique({ where: { guestId_day: { guestId, day } } })
      : null,
    prisma.guestUsage.aggregate({ where: { ip, day }, _sum: { count: true } }),
  ]);
  return { used: mine?.count || 0, ipUsed: ipRows._sum.count || 0 };
}

// POST /guest/session: a new guest token (or the same guest's status)
export async function startGuestSession(req, res) {
  try {
    const guestId = readGuestId(req) || crypto.randomUUID();
    const token = jwt.sign({ guestId }, guestSecret(), { expiresIn: TOKEN_LIFETIME });
    const limit = await getGuestDailyLimit();
    const { used } = await usageToday(guestId, req.ip);
    const models = await guestModels();
    return res.status(200).json({
      status: true,
      data: {
        token,
        limit,
        remaining: Math.max(limit - used, 0),
        maxModels: MAX_MODELS_PER_MESSAGE,
        models: models.map((m) => ({ id: m.id, name: m.name })),
      },
    });
  } catch (error) {
    logger.error("Error starting guest session:", error);
    return res.status(500).json({ status: false, message: "Guest mode is unavailable right now" });
  }
}

// POST /guest/chat  { content, models: [names], history: [{role, content}] }
export async function guestChat(req, res) {
  const guestId = readGuestId(req);
  if (!guestId) {
    return res.status(401).json({ status: false, message: "Guest session expired. Please reload the page." });
  }
  const { content, models: requested, history = [] } = req.body;

  try {
    const limit = await getGuestDailyLimit();
    const { used, ipUsed } = await usageToday(guestId, req.ip);
    const everyone = await prisma.guestUsage.aggregate({
      where: { day: today() },
      _sum: { count: true },
    });
    if ((everyone._sum.count || 0) >= totalDailyLimit()) {
      return res.status(429).json({
        status: false,
        limitReached: true,
        message: "Free guest messages are used up for today. Sign up to keep chatting.",
        data: { remaining: 0, limit },
      });
    }
    if (used >= limit || ipUsed >= limit * IP_LIMIT_FACTOR) {
      return res.status(429).json({
        status: false,
        limitReached: true,
        message: "You've used all your free guest messages for today. Sign up to keep chatting.",
        data: { remaining: 0, limit },
      });
    }

    const allowed = await guestModels();
    const chosen = allowed.filter((m) => requested.includes(m.name) && m.key);
    if (chosen.length === 0) {
      return res.status(400).json({ status: false, message: "Please choose one of the free guest models." });
    }

    // Count the message before calling the models, so parallel requests
    // can't all slip under the limit.
    const day = today();
    await prisma.guestUsage.upsert({
      where: { guestId_day: { guestId, day } },
      create: { guestId, day, ip: req.ip, count: 1 },
      update: { count: { increment: 1 } },
    });

    // Only the newest part of a long guest chat is sent to the models
    const conversationHistory = historyForModel(
      history.map((m) => ({ role: m.role, content: m.content })),
      null,
      GUEST_HISTORY_TOKENS
    );
    const results = await Promise.all(
      chosen.map(async (model) => {
        const usage = {};
        try {
          const response = await openAIService.generateOutput(
            content,
            model.model,
            decryptSecret(model.key),
            model.url,
            conversationHistory,
            model.name,
            false,
            [],
            null,
            usage
          );
          return { name: model.name, response, usage };
        } catch (error) {
          logger.warn(`Guest call to ${model.name} failed: ${error.message}`);
          return {
            name: model.name,
            response: `${model.name} could not answer: ${aiController.describeProviderError(error)}. Please try another model.`,
            error: true,
            usage,
          };
        }
      })
    );

    const inputTokens = results.reduce((sum, r) => sum + (r.usage.inputTokens || 0), 0);
    const outputTokens = results.reduce((sum, r) => sum + (r.usage.outputTokens || 0), 0);
    await prisma.guestUsage.update({
      where: { guestId_day: { guestId, day } },
      data: { inputTokens: { increment: inputTokens }, outputTokens: { increment: outputTokens } },
    });

    return res.status(200).json({
      status: true,
      data: {
        responses: results.map(({ name, response, error }) => ({ name, response, error: !!error })),
        remaining: Math.max(limit - used - 1, 0),
        limit,
      },
    });
  } catch (error) {
    logger.error("Error in guest chat:", error);
    return res.status(500).json({ status: false, message: "Something went wrong. Please try again." });
  }
}
