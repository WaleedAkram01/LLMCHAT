import express from "express";
import aiController from "../controllers/aiController.js";
import {
  admin,
  protect,
  selfOnly,
  ownsChat,
  ownsConversation,
} from "../middleware/authMiddleware.js";
import { schemas, validate } from "../validation/schemas.js";
const router = express.Router();

router.post(
  "/chat",
  protect,
  validate(schemas.chat),
  selfOnly,
  ownsChat,
  ownsConversation,
  aiController.getResponse
);
// The Stop button: ends the caller's own running message
router.post("/chat/stop", protect, validate(schemas.stopChat), aiController.stopResponse);
// below is with filter check on client side
router.get("/models", protect, selfOnly, aiController.getAvailableModels);
// below allModels is without any filter being used on admin panel
router.get("/allModels", admin, aiController.getAllTheModels);
router.post("/models", admin, validate(schemas.createModel), aiController.createModel);
router.get("/models/:id", admin, aiController.getModelById);
router.put("/models/:id", admin, validate(schemas.updateModel), aiController.updateModel);
router.post("/models/:id/test", admin, aiController.testModel);
router.delete("/models/:id", admin, aiController.deleteModel);
export default router;
