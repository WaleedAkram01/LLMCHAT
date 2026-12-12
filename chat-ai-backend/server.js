import "./src/config/env.js";

import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import prisma from "./src/config/prisma.js";
import apiRoutes from "./src/routes/index.js";
import purchaseController from "./src/controllers/purchaseController.js";
import { randomUUID } from "node:crypto";
import pinoHttp from "pino-http";
import logger, { baseLogger } from "./src/utils/logger.js";

const app = express();
const port = process.env.PORT || 5001;

if (!process.env.JWT_SECRET) {
  logger.error("CRITICAL ERROR: JWT_SECRET environment variable is not set");
  process.exit(1);
}
// Comma-separated list, e.g. "http://localhost:3000,https://app.example.com"
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
if (!process.env.KEY_ENCRYPTION_SECRET) {
  logger.warn("KEY_ENCRYPTION_SECRET is not set; AI provider keys are stored unencrypted");
}
if (allowedOrigins.length === 0) {
  logger.warn("CORS_ORIGINS is not set; allowing all origins");
}

// Middlewares
app.set("trust proxy", 1);
// One log line per request, tagged with an id (also returned as X-Request-Id)
app.use(
  pinoHttp({
    logger: baseLogger,
    genReqId: (req, res) => {
      const id = req.headers["x-request-id"] || randomUUID();
      res.setHeader("X-Request-Id", id);
      return id;
    },
    // Never log auth headers or cookies
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, url: req.url }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  })
);
// Uploaded images are loaded cross-origin by the frontend
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors(allowedOrigins.length ? { origin: allowedOrigins } : undefined));
// Stripe signs the raw request body, so this must run before express.json()
app.post(
  "/api/v1/purchase/webhook",
  express.raw({ type: "application/json" }),
  purchaseController.handleWebhook
);
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: parseInt(process.env.API_RATE_LIMIT) || 500,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
// Stricter limit against password guessing and email spam
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: parseInt(process.env.AUTH_RATE_LIMIT) || 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

// Server errors must not show internal details (database host, SQL, stack
// traces) to the browser. The full error is still written to the log.
app.use((req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && body && typeof body === "object" && process.env.NODE_ENV !== "development") {
      const { error, ...rest } = body;
      if (typeof rest.message === "string" && /prisma|database|invocation|ECONN|\n/i.test(rest.message)) {
        rest.message = "Something went wrong on the server. Please try again.";
      }
      return json(rest);
    }
    return json(body);
  };
  next();
});

// Mount Routes
app.use("/api/v1", apiLimiter);
app.use(["/api/v1/auth", "/api/v1/admin/login"], authLimiter);
app.use("/api/v1", apiRoutes);

app.use((err, req, res, next) => {
  logger.error(err.stack);
  res.status(500).json({
    success: false,
    message: "Server Error",
    error: process.env.NODE_ENV === "development" ? err.message : undefined,
  });
});

// Server Listener
app.listen(port, () => {
  logger.info(`Server is running on http://localhost:${port}`);
  warnAboutMissingDefaults();
});

// Chat needs an active TokenPricing row and signup needs a trial plan.
// Say so clearly at startup instead of failing later with a vague error.
async function warnAboutMissingDefaults() {
  try {
    const [pricing, trial] = await Promise.all([
      prisma.tokenPricing.findFirst({ where: { isActive: true } }),
      prisma.subscription.findFirst({ where: { isTrialPlan: true } }),
    ]);
    if (!pricing) logger.warn("No active TokenPricing row: every chat will fail. Run `npm run seed-defaults`.");
    if (!trial) logger.warn("No trial plan: new users get 0 credits. Run `npm run seed-defaults`.");
  } catch (error) {
    logger.warn(`Could not check default rows: ${error.message}`);
  }
}
