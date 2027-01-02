import { getPlanAccess } from "../services/planAccess.js";
// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import logger from "../utils/logger.js";

class CreditsController {
  // CRUD Operations for Token Pricing (credits per dollar)
  // above are only for the credit to dollar
  async getCurrentTokenPricing(req, res) {
    try {
      const tokenPricing = await prisma.tokenPricing.findFirst({
        where: { isActive: true },
        orderBy: { updatedAt: "desc" },
      });

      if (!tokenPricing) {
        return res.status(404).json({
          status: false,
          message: "No active token pricing found",
          data: null,
        });
      }

      return res.status(200).json({
        status: true,
        message: "Token pricing retrieved",
        data: tokenPricing,
      });
    } catch (error) {
      logger.error("Error retrieving token pricing:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve token pricing: " + error.message,
        data: null,
      });
    }
  }

  async updateTokenPricing(req, res) {
    try {
      const { creditsPerDollar } = req.body;

      if (creditsPerDollar === undefined || creditsPerDollar <= 0) {
        return res.status(400).json({
          status: false,
          message: "Valid creditsPerDollar value is required",
          data: null,
        });
      }

      // Deactivate all current pricing entries
      await prisma.tokenPricing.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      });

      // Create a new active pricing entry
      const newPricing = await prisma.tokenPricing.create({
        data: {
          creditsPerDollar: parseInt(creditsPerDollar),
          isActive: true,
        },
      });

      return res.status(200).json({
        status: true,
        message: "Token pricing updated successfully",
        data: newPricing,
      });
    } catch (error) {
      logger.error("Error updating token pricing:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to update token pricing: " + error.message,
        data: null,
      });
    }
  }

  async getTokenPricingHistory(req, res) {
    try {
      // Get pricing history, ordered by most recent first
      const pricingHistory = await prisma.tokenPricing.findMany({
        orderBy: { createdAt: "desc" },
      });

      return res.status(200).json({
        status: true,
        message: "Token pricing history retrieved",
        data: pricingHistory,
      });
    } catch (error) {
      logger.error("Error retrieving token pricing history:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve token pricing history: " + error.message,
        data: null,
      });
    }
  }
  // above are only to get the user's token info.

  async getUserAvailableTokens(req, res) {
    try {
      const userId = req.params.userId || req.user?.id;

      if (!userId) {
        return res.status(400).json({
          status: false,
          message: "User ID is required",
          data: null,
        });
      }

      const userIdInt = parseInt(userId, 10);

      if (isNaN(userIdInt)) {
        return res.status(400).json({
          status: false,
          message: "Invalid user ID format",
          data: null,
        });
      }

      const user = await prisma.user.findFirst({
        where: { id: userIdInt },
        select: { id: true },
      });

      if (!user) {
        return res.status(404).json({
          status: false,
          message: "User not found",
          data: null,
        });
      }

      // Same rule as the chat endpoint. May renew the plan, so the balance is
      // read after it.
      const { userSubscription } = await getPlanAccess(prisma, userIdInt);
      const balance = await prisma.user.findUnique({
        where: { id: userIdInt },
        select: { tokensEarned: true, totalTokens: true },
      });

      // While a renewal payment is retried the period is over, but the plan
      // still works until expiresAt
      const periodEnd = userSubscription?.currentPeriodEnd;
      const endsAt =
        periodEnd && periodEnd > new Date() ? periodEnd : userSubscription?.expiresAt ?? null;

      return res.status(200).json({
        status: true,
        message: "User tokens retrieved successfully",
        data: {
          tokensEarned: balance.tokensEarned,
          totalTokens: balance.totalTokens,
          expiresAt: endsAt,
          hasActiveSubscription: !!userSubscription,
        },
      });
    } catch (error) {
      logger.error("Error retrieving user tokens:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve user tokens: " + error.message,
        data: null,
      });
    }
  }
}

export default new CreditsController();
