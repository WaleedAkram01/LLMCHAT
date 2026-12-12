import express from "express";

import chatController from "../controllers/chatController.js";
import { protect, selfOnly, ownsChat } from "../middleware/authMiddleware.js";
const router = express.Router();
router.get("/user/:userId", protect, selfOnly, chatController.getUserChats);

router.get("/id/:chatId", protect, ownsChat, chatController.getChatById);

// share chat api
router.get(
  "/share/generate/:chatId",
  protect,
  ownsChat,
  chatController.generateShareToken
);
// public: anyone with the share token can view
router.get("/share/view/:shareToken", chatController.getSharedChat);
export default router;
