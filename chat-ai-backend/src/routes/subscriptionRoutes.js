import express from "express";
import subscriptionController from "../controllers/subscriptionController.js";
import { admin, protect, selfOnly } from "../middleware/authMiddleware.js";

const router = express.Router();
// Static paths must come before "/:id" or they are captured by it
router.get("/visible", subscriptionController.getVisibleSubscriptions);
router.get("/trial", subscriptionController.getTrialSubscription);
router.post(
  "/assign-trial",
  protect,
  selfOnly,
  subscriptionController.assignTrialSubscription
);

router.post("/", admin, subscriptionController.createSubscription);
router.get("/", subscriptionController.getSubscriptions);
router.get("/:id", subscriptionController.getSubscriptionById);
router.put("/:id", admin, subscriptionController.updateSubscription);
router.delete("/:id", admin, subscriptionController.deleteSubscription);
router.post(
  "/assign-sub",
  admin,
  subscriptionController.assignSubscriptionToUser
);
export default router;
