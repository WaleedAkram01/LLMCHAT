// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../../config/prisma.js";
import logger from "../../utils/logger.js";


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
  async softDeleteUser(req, res) {
    try {
      const { userId } = req.params;
      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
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
      await prisma.user.update({
        where: { id: parseInt(userId) },
        data: {
          softDeleted: true,
          deletedAt: new Date(),
        },
      });
      return res.status(200).json({
        success: true,
        message: "User deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to delete user",
        error: error.message,
      });
    }
  }
}

export default new UsersController();
