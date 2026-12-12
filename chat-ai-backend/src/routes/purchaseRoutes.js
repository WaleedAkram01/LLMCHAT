import express from "express";
import purchaseController from "../controllers/purchaseController.js";
import { admin, protect, selfOnly } from "../middleware/authMiddleware.js";
import { schemas, validate } from "../validation/schemas.js";
const router = express.Router();

// router.post("/create-payment-intent", purchaseController.createPaymentIntent);
// router.post("/purchase-subscription", purchaseController.purchaseSubscription);
router.post(
  "/create-subscription-session",
  protect,
  validate(schemas.checkoutSession),
  selfOnly,
  purchaseController.createSubscriptionSession
);
router.post(
  "/complete-subscription",
  protect,
  validate(schemas.completeCheckout),
  selfOnly,
  purchaseController.completeSubscriptionPurchase
);
router.post("/cancel-subscription", protect, selfOnly, purchaseController.cancelSubscription);
router.get(
  "/payment-history/:userId",
  protect,
  selfOnly,
  purchaseController.getPaymentHistory);
// ------------ new
router.get(
  "/check-subscription/:userId",
  protect,
  selfOnly,
  purchaseController.checkActiveSubscription
);

// ------------------- for admin ----------------------
router.get("/transactions", admin, purchaseController.getAllTransactions);
export default router;
