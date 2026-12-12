import express from "express";
import ConversationController from "../controllers/conversationController.js";
import {
  protect,
  selfOnly,
  ownsConversation,
} from "../middleware/authMiddleware.js";
import { schemas, validate } from "../validation/schemas.js";

const router = express.Router();

router.use(protect);

router.get("/user/:userId", selfOnly, ConversationController.getUserConversations);
router.get("/:conversationId", ownsConversation, ConversationController.getConversationById);
// add ?includeFull=true' in above for full response
router.post(
  "/",
  validate(schemas.createConversation),
  selfOnly,
  ConversationController.createConversation);
router.put(
  "/:conversationId",
  ownsConversation,
  validate(schemas.updateConversation),
  ConversationController.updateConversation);
router.delete("/:conversationId", ownsConversation, ConversationController.deleteConversation);

export default router;
