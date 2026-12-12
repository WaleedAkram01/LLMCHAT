import express from "express";
import {
  getUserProfile,
  updateUserProfile,
  changePassword,
} from "../controllers/userController.js";
import { protect } from "../middleware/authMiddleware.js";
import { schemas, validate } from "../validation/schemas.js";

const router = express.Router();

// All routes are protected
router.use(protect);

router.get("/profile", getUserProfile);
router.put("/profile", validate(schemas.updateProfile), updateUserProfile);
router.put("/change-password", validate(schemas.changePassword), changePassword);

export default router;
