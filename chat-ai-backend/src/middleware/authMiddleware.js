import jwt from "jsonwebtoken";
import prisma from "../config/prisma.js";
import logger from "../utils/logger.js";

// Forwards errors from async middleware to the Express error handler
const catchAsync = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const getBearerToken = (req) => {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) {
    return header.split(" ")[1];
  }
  return null;
};

// Verifies the JWT and attaches the user to req.user
export const protect = async (req, res, next) => {
  const token = getBearerToken(req);

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Not authorized, no token provided",
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({
      success: false,
      message: "Not authorized, token failed",
    });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        name: true,
        email: true,
        emailVerified: true,
        referralCode: true,
        tokensEarned: true,
        totalTokens: true,
        role: true,
        softDeleted: true,
        isBanned: true,
        passwordChangedAt: true,
      },
    });

    if (!user || user.softDeleted) {
      return res.status(401).json({
        success: false,
        message: "User not found",
      });
    }

    // A password change signs out every session that started before it.
    // (1 second of slack: a JWT's issue time is rounded down to the second.)
    if (
      user.passwordChangedAt &&
      decoded.iat * 1000 < user.passwordChangedAt.getTime() - 1000
    ) {
      return res.status(401).json({
        success: false,
        message: "Your password was changed. Please log in again.",
      });
    }

    if (user.isBanned) {
      return res.status(403).json({
        success: false,
        banned: true,
        message: "This account has been suspended. Please contact support.",
      });
    }

    const { passwordChangedAt, ...publicUser } = user;
    req.user = publicUser;
    next();
  } catch (error) {
    logger.error("Authentication error:", error);
    return res.status(500).json({
      success: false,
      message: "Authentication error",
    });
  }
};

// Requires an authenticated user with the admin role
export const admin = (req, res, next) => {
  protect(req, res, () => {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Not authorized as an admin",
      });
    }
    next();
  });
};

// Rejects requests that reference another user's id (in params, query or
// body) unless the caller is an admin. Must run after `protect`.
export const selfOnly = (req, res, next) => {
  if (req.user.role === "admin") return next();

  const sources = [req.params, req.query, req.body];
  for (const source of sources) {
    if (source && source.userId !== undefined && source.userId !== null) {
      if (Number(source.userId) !== req.user.id) {
        return res.status(403).json({
          success: false,
          message: "Not authorized to access another user's data",
        });
      }
    }
  }
  next();
};

// Ensures :conversationId (param) or conversationId (body) belongs to req.user
export const ownsConversation = catchAsync(async (req, res, next) => {
  const raw = req.params.conversationId ?? req.body?.conversationId;
  if (raw === undefined || raw === null || raw === "") return next();
  if (req.user.role === "admin") return next();

  const id = parseInt(raw, 10);
  if (Number.isNaN(id)) {
    return res.status(400).json({ success: false, message: "Invalid conversation id" });
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id },
    select: { userId: true },
  });
  if (!conversation || conversation.userId !== req.user.id) {
    return res.status(404).json({ success: false, message: "Conversation not found" });
  }
  next();
});

// Ensures :chatId (param) or chatId (body) belongs to req.user
export const ownsChat = catchAsync(async (req, res, next) => {
  const raw = req.params.chatId ?? req.body?.chatId;
  if (raw === undefined || raw === null || raw === "") return next();
  if (req.user.role === "admin") return next();

  const id = parseInt(raw, 10);
  if (Number.isNaN(id)) {
    return res.status(400).json({ success: false, message: "Invalid chat id" });
  }

  const chat = await prisma.chat.findUnique({
    where: { id },
    select: { userId: true },
  });
  if (!chat || chat.userId !== req.user.id) {
    return res.status(404).json({ success: false, message: "Chat not found" });
  }
  next();
});
