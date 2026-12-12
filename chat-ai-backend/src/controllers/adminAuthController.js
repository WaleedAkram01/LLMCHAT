import bcrypt from "bcryptjs";
// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import jwt from "jsonwebtoken";
import logger from "../utils/logger.js";

const generateToken = (userId) => {
  return jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
};
export const adminLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Please provide email and password",
      });
    }

    const user = await prisma.user.findUnique({
      where: { email },
    });

    // One answer for every failure, so the login form can't be used to find
    // out which emails exist or which of them are admins.
    const isPasswordMatch =
      !!user?.password && (await bcrypt.compare(password, user.password));
    if (!user || !isPasswordMatch || user.role !== "admin" || user.softDeleted) {
      return res.status(401).json({
        success: false,
        message: "Invalid credentials",
      });
    }

    const token = generateToken(user.id);

    res.status(200).json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    logger.error("Admin login error:", error);
    res.status(500).json({
      success: false,
      message: "An error occurred during admin login",
      error: error.message,
    });
  }
};
export const changeAdminPass = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const adminId = req.user?.id;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Please provide current and new password",
      });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters",
      });
    }
    const admin = await prisma.user.findUnique({
      where: { id: adminId, role: "admin" },
    });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found",
      });
    }
    const isPasswordMatch = await bcrypt.compare(
      currentPassword,
      admin.password
    );
    // 400, not 401: a typo must not look like an expired session
    if (!isPasswordMatch) {
      return res.status(400).json({
        success: false,
        message: "Current password is incorrect",
      });
    }
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    // Every other admin session is signed out
    await prisma.user.update({
      where: { id: adminId },
      data: { password: hashedPassword, passwordChangedAt: new Date() },
    });
    return res.status(200).json({
      success: true,
      message: "Password changed successfully",
      // A fresh token keeps this session signed in
      token: generateToken(adminId),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to change password",
      error: error.message,
    });
  }
};
