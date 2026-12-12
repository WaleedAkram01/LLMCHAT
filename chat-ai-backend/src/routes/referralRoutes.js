import express from "express";
import {
  setupUserReferral,
  getUserReferralInfo,
  findUserByReferralCode,
} from "../controllers/referralController.js";
import { admin, protect, selfOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

// Referral rewards are applied at registration; this is an admin-only repair tool
router.post("/setup", admin, setupUserReferral);

router.get("/info/:userId", protect, selfOnly, getUserReferralInfo);

router.get("/code/:referralCode", findUserByReferralCode);

export default router;
