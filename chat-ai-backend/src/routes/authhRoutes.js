import express from "express";
import {
  register,
  login,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  googleLogin,
} from "../controllers/authController.js";
import { schemas, validate } from "../validation/schemas.js";

const router = express.Router();

router.post("/register", validate(schemas.register), register);
router.post("/login", validate(schemas.login), login);
router.post("/google-login", validate(schemas.googleLogin), googleLogin);
router.post("/verify-email", validate(schemas.verifyEmail), verifyEmail);
router.post(
  "/resend-verification",
  validate(schemas.emailOnly),
  resendVerification
);
router.post("/forgot-password", validate(schemas.emailOnly), forgotPassword);
router.post("/reset-password", validate(schemas.resetPassword), resetPassword);

export default router;
