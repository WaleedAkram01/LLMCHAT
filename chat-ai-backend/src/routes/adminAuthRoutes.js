// routes/adminAuthRoutes.js
import express from "express";
import { adminLogin, changeAdminPass } from "../controllers/adminAuthController.js";
import UsersController from "../controllers/adminPanel/usersController.js";
import { getSettings, updateSettings } from "../controllers/adminPanel/settingsController.js";
import {
  adjustCredits,
  getDashboard,
  getUserUsage,
  setBanned,
} from "../controllers/adminPanel/dashboardController.js";
import { admin } from "../middleware/authMiddleware.js";
import { schemas, validate } from "../validation/schemas.js";

const router = express.Router();

// Admin auth routes
// Admin accounts are created with scripts/createAdmin.js, never over HTTP
router.post("/login", validate(schemas.login), adminLogin);
router.put(
  "/change-admin-password",
  admin,
  validate(schemas.changePassword),
  changeAdminPass
);
router.get("/get-users", admin, UsersController.getAllUsers);
router.delete("/user/:userId", admin, UsersController.softDeleteUser);
router.get("/settings", admin, getSettings);
router.get("/dashboard", admin, getDashboard);
router.get("/user/:userId/usage", admin, getUserUsage);
router.put("/user/:userId/credits", admin, validate(schemas.adjustCredits), adjustCredits);
router.put("/user/:userId/ban", admin, validate(schemas.setBanned), setBanned);
router.put("/settings", admin, validate(schemas.adminSettings), updateSettings);

// Protected admin routes
// router.get("/dashboard", admin, (req, res) => {
//   res.json({ message: "Admin dashboard" });
// });

export default router;
