import express from "express";
import rateLimit from "express-rate-limit";
import { guestChat, startGuestSession } from "../controllers/guestController.js";
import { schemas, validate } from "../validation/schemas.js";

const router = express.Router();

// Extra burst protection on top of the daily limit
const guestLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: parseInt(process.env.GUEST_BURST_LIMIT) || 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

router.post("/session", guestLimiter, startGuestSession);
router.post("/chat", guestLimiter, validate(schemas.guestChat), guestChat);

export default router;
