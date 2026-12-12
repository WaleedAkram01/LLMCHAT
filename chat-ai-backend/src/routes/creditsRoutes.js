import express from "express";
import creditsController from "../controllers/creditsController.js";
import { admin, protect, selfOnly } from "../middleware/authMiddleware.js";
import { schemas, validate } from "../validation/schemas.js";
const router = express.Router();
router.get("/", creditsController.getCurrentTokenPricing);
router.post("/", admin, validate(schemas.tokenPricing), creditsController.updateTokenPricing);
router.get("/history", admin, creditsController.getTokenPricingHistory);

// route to get user's token info
router.get("/:userId/tokens", protect, selfOnly, creditsController.getUserAvailableTokens);
export default router;
