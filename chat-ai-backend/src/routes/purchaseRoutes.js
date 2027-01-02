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
// Plan changes for a user who already pays
router.post(
  "/change-plan/preview",
  protect,
  validate(schemas.checkoutSession),
  selfOnly,
  purchaseController.previewPlanChange
);
router.post(
  "/change-plan",
  protect,
  validate(schemas.checkoutSession),
  selfOnly,
  purchaseController.changePlan
);
router.post("/cancel-subscription", protect, selfOnly, purchaseController.cancelSubscription);
router.post("/resume-subscription", protect, selfOnly, purchaseController.resumeSubscription);
router.post("/billing-portal", protect, selfOnly, purchaseController.openBillingPortal);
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
