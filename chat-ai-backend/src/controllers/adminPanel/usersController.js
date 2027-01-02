// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../../config/prisma.js";
import fs from "fs";
import path from "path";
import logger from "../../utils/logger.js";
import { uploadsDir } from "../../routes/uploadRoutes.js";


class UsersController {
  async getAllUsers(req, res) {
    try {
      // Build the where clause to exclude admin users
      const where = {
        role: {
          not: "admin",
        },
        softDeleted: false,
      };

      // Get all non-admin users
      const users = await prisma.user.findMany({
        where,
        orderBy: {
          createdAt: "desc",
        },
        select: {
          id: true,
          name: true,
          email: true,
          emailVerified: true,
          createdAt: true,
          updatedAt: true,
          referralCode: true,
          referralCount: true,
          tokensEarned: true,
          totalTokens: true,
          isBanned: true,
          subscriptions: {
            where: {
              active: true,
            },
            select: {
              subscription: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      });
      const transformedUsers = users.map((user) => ({
        ...user,
        subscriptionNames: user.subscriptions.map(
          (sub) => sub.subscription.name
        ),
        subscriptions: undefined, // Remove the nested structure
      }));

      return res.status(200).json({
        success: true,
        data: transformedUsers,
      });
    } catch (error) {
      logger.error("Error fetching users:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to fetch users",
        error: error.message,
      });
    }
  }
  // Deletes the user for good: the account, chats, plans, payments and
  // uploaded files. The email can then be used to sign up again.
  // Kept: credit usage records (ModelUsageRecord keeps the user's id) for
  // the usage totals. Users they referred stay, without the link.
  // Refused while a paid Stripe subscription is running, because Stripe
  // would keep charging a user who no longer exists.
  async deleteUser(req, res) {
    try {
      const userId = parseInt(req.params.userId);
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: {
          subscriptions: {
            where: {
              stripeSubscriptionId: { not: null },
              stripeSubscriptionStatus: { in: ["active", "trialing", "past_due"] },
            },
            select: { id: true },
          },
        },
      });
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }
      if (user.role === "admin") {
        return res.status(403).json({
          success: false,
          message: "Cannot delete admin users",
        });
      }
      if (user.subscriptions.length > 0) {
        return res.status(409).json({
          success: false,
          message: "This user has a paid plan running in Stripe. Cancel it first, then delete the user.",
        });
      }

      await prisma.user.delete({ where: { id: userId } });

      // Their uploaded files are named "<userId>_..."
      let filesRemoved = 0;
      try {
        for (const name of fs.readdirSync(uploadsDir)) {
          if (name.startsWith(`${userId}_`)) {
            fs.rmSync(path.join(uploadsDir, name), { force: true });
            filesRemoved++;
          }
        }
      } catch (fileError) {
        logger.warn(`Could not remove uploads of user ${userId}: ${fileError.message}`);
      }

      logger.info(`Admin deleted user ${userId} (${filesRemoved} uploaded files removed)`);
      return res.status(200).json({
        success: true,
        message: "User deleted",
      });
    } catch (error) {
      logger.error("Failed to delete user:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to delete user",
      });
    }
  }
}

export default new UsersController();
