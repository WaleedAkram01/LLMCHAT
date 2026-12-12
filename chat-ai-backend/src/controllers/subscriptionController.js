import prisma from "../config/prisma.js";
import messages from "../contants/messages.js";
import stripeHelper from "../utils/stripeHelper.js";
import logger from "../utils/logger.js";

// Public plan endpoints must never expose a model's provider API key.
const SAFE_MODEL_FIELDS = { id: true, name: true, model: true, isAvailable: true };

class SubscriptionController {
  // Create a new subscription plan
  async createSubscription(req, res) {
    try {
      const {
        name,
        description,
        priceMonthly,
        priceYearly,
        tokens,
        renewalType,
        planType,
        isVisible,
        durationDays,
        isTrialPlan,
        carryOverTokens,
        aiModelIds,
      } = req.body;

      // Validate required fields
      if (!name || tokens === undefined) {
        return res.status(400).json({
          success: false,
          message: "Missing required fields: name and tokens are required",
        });
      }
      if (!isTrialPlan && !(Number(priceMonthly) > 0) && !(Number(priceYearly) > 0)) {
        return res.status(400).json({
          success: false,
          message:
            "At least one pricing option is required for non-trial plans",
        });
      }

      const newSubscription = await prisma.subscription.create({
        data: {
          name,
          description: description || "",
          priceMonthly: priceMonthly ? Number(priceMonthly) : null,
          priceYearly: priceYearly ? Number(priceYearly) : null,
          tokens: Number(tokens),
          renewalType: renewalType || (isTrialPlan ? "NONE" : null),
          planType: planType || "STANDARD",
          isVisible: isVisible !== undefined ? Boolean(isVisible) : true,
          durationDays: durationDays
            ? Number(durationDays)
            : isTrialPlan
            ? 7
            : null,
          isTrialPlan: Boolean(isTrialPlan),
          carryOverTokens: Boolean(carryOverTokens),
          ...(aiModelIds &&
            aiModelIds.length > 0 && {
              aiModels: {
                create: aiModelIds.map((modelId) => ({
                  aiModel: {
                    connect: { id: Number(modelId) },
                  },
                })),
              },
            }),
        },
      });

      // Sync with Stripe if it's not a trial plan
      if (!isTrialPlan) {
        try {
          await stripeHelper.syncSubscriptionToStripe(newSubscription);
        } catch (stripeError) {
          logger.error("Error syncing with Stripe:", stripeError);
          // Continue with the response even if Stripe sync fails
        }
      }

      return res.status(201).json({
        success: true,
        message: messages.SUBSCRIPTION_CREATED_SUCCESSFULLY,
        data: newSubscription,
      });
    } catch (error) {
      logger.error("Error creating subscription:", error);
      return res.status(500).json({
        success: false,
        message: messages.ERROR_CREATING,
        error: error.message,
      });
    }
  }
  // Get all subscriptions
  async getSubscriptions(req, res) {
    try {
      const subscriptions = await prisma.subscription.findMany({
        include: {
          aiModels: {
            include: {
              aiModel: { select: SAFE_MODEL_FIELDS },
            },
          },
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      const formattedSubscriptions = subscriptions.map((subscription) => {
        const { aiModels, ...subscriptionData } = subscription;
        return {
          ...subscriptionData,
          aiModels: aiModels.map((relation) => relation.aiModel),
        };
      });

      return res.status(200).json({
        success: true,
        message: messages.SUBSCRIPTION_FETCHED_SUCCESSFULLY,
        data: formattedSubscriptions,
      });
    } catch (error) {
      logger.error("Error fetching subscriptions:", error);
      return res.status(500).json({
        success: false,
        message: messages.SUBSCRIPTION_FETCHING_ERROR,
        error: error.message,
      });
    }
  }
  async getVisibleSubscriptions(req, res) {
    try {
      const subscriptions = await prisma.subscription.findMany({
        where: {
          isVisible: true,
        },
        include: {
          aiModels: {
            include: {
              aiModel: { select: SAFE_MODEL_FIELDS },
            },
          },
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      // Format the response to make AI models list more accessible
      const formattedSubscriptions = subscriptions.map((subscription) => {
        const { aiModels, ...subscriptionData } = subscription;
        return {
          ...subscriptionData,
          aiModels: aiModels.map((relation) => relation.aiModel),
        };
      });

      return res.status(200).json({
        success: true,
        message: messages.SUBSCRIPTION_FETCHED_SUCCESSFULLY,
        data: formattedSubscriptions,
      });
    } catch (error) {
      logger.error("Error fetching visible subscriptions:", error);
      return res.status(500).json({
        success: false,
        message: messages.SUBSCRIPTION_FETCHING_ERROR,
        error: error.message,
      });
    }
  }

  async getTrialSubscription(req, res) {
    try {
      const trialSubscription = await prisma.subscription.findFirst({
        where: {
          isTrialPlan: true,
        },
        include: {
          aiModels: {
            include: {
              aiModel: { select: SAFE_MODEL_FIELDS },
            },
          },
        },
      });

      if (!trialSubscription) {
        return res.status(404).json({
          success: false,
          message: "Trial subscription not found",
        });
      }

      // Format the response
      const { aiModels, ...subscriptionData } = trialSubscription;
      const formattedSubscription = {
        ...subscriptionData,
        aiModels: aiModels.map((relation) => relation.aiModel),
      };

      return res.status(200).json({
        success: true,
        message: "Trial subscription fetched successfully",
        data: formattedSubscription,
      });
    } catch (error) {
      logger.error("Error fetching trial subscription:", error);
      return res.status(500).json({
        success: false,
        message: "Error fetching trial subscription",
        error: error.message,
      });
    }
  }
  // Get a specific subscription by ID
  async getSubscriptionById(req, res) {
    try {
      const { id } = req.params;

      const subscription = await prisma.subscription.findUnique({
        where: {
          id: parseInt(id),
        },
        include: {
          aiModels: {
            include: {
              aiModel: { select: SAFE_MODEL_FIELDS },
            },
          },
        },
      });

      if (!subscription) {
        return res.status(404).json({
          success: false,
          message: messages.SUBSCRIPTION_NOT_FOUND,
        });
      }

      const { aiModels, ...subscriptionData } = subscription;
      const formattedSubscription = {
        ...subscriptionData,
        aiModels: aiModels.map((relation) => relation.aiModel),
      };

      return res.status(200).json({
        success: true,
        message: messages.SUBSCRIPTION_FETCHED,
        data: formattedSubscription,
      });
    } catch (error) {
      logger.error("Error fetching subscription:", error);
      return res.status(500).json({
        success: false,
        message: messages.SUBSCRIPTION_FETCHING_ERROR,
        error: error.message,
      });
    }
  }

  // Update a subscription

  async updateSubscription(req, res) {
    try {
      const { id } = req.params;
      const {
        name,
        description,
        priceMonthly,
        priceYearly,
        tokens,
        renewalType,
        planType,
        isVisible,
        durationDays,
        isTrialPlan,
        carryOverTokens,
        aiModelIds,
      } = req.body;

      // Check if subscription exists
      const existingSubscription = await prisma.subscription.findUnique({
        where: {
          id: parseInt(id),
        },
        include: {
          aiModels: true,
        },
      });

      if (!existingSubscription) {
        return res.status(404).json({
          success: false,
          message: messages.SUBSCRIPTION_NOT_FOUND,
        });
      }

      // A blank field means "unchanged" (it used to become 0). A price of 0
      // removes that option, together with its old Stripe price, so
      // checkout can no longer sell it at the old amount.
      const given = (v) => v !== undefined && v !== null && v !== "";
      const updateData = {};
      if (name !== undefined) updateData.name = name;
      if (description !== undefined) updateData.description = description;
      if (given(priceMonthly)) {
        const price = Number(priceMonthly);
        updateData.priceMonthly = price > 0 ? price : null;
        if (!(price > 0)) updateData.stripePriceIdMonthly = null;
      }
      if (given(priceYearly)) {
        const price = Number(priceYearly);
        updateData.priceYearly = price > 0 ? price : null;
        if (!(price > 0)) updateData.stripePriceIdYearly = null;
      }
      if (given(tokens)) updateData.tokens = Number(tokens);
      if (renewalType !== undefined) updateData.renewalType = renewalType;
      if (planType !== undefined) updateData.planType = planType;
      if (isVisible !== undefined) updateData.isVisible = Boolean(isVisible);
      if (given(durationDays)) updateData.durationDays = Number(durationDays);
      if (isTrialPlan !== undefined)
        updateData.isTrialPlan = Boolean(isTrialPlan);
      if (carryOverTokens !== undefined)
        updateData.carryOverTokens = Boolean(carryOverTokens);

      // Update subscription
      const updatedSubscription = await prisma.$transaction(async (prisma) => {
        // 1. Update the subscription itself
        const updated = await prisma.subscription.update({
          where: {
            id: parseInt(id),
          },
          data: updateData,
          include: {
            aiModels: {
              include: {
                aiModel: { select: SAFE_MODEL_FIELDS },
              },
            },
          },
        });

        // 2. Update AI model relationships if provided
        if (aiModelIds !== undefined) {
          // Delete existing relationships
          await prisma.subscriptionAiModel.deleteMany({
            where: {
              subscriptionId: parseInt(id),
            },
          });

          // Create new relationships
          if (aiModelIds.length > 0) {
            for (const modelId of aiModelIds) {
              await prisma.subscriptionAiModel.create({
                data: {
                  subscriptionId: parseInt(id),
                  aiModelId: Number(modelId),
                },
              });
            }
          }

          // Fetch updated subscription with new AI model relationships
          return await prisma.subscription.findUnique({
            where: {
              id: parseInt(id),
            },
            include: {
              aiModels: {
                include: {
                  aiModel: { select: SAFE_MODEL_FIELDS },
                },
              },
            },
          });
        }

        return updated;
      });

      // Sync with Stripe if it's not a trial plan
      if (!updatedSubscription.isTrialPlan) {
        try {
          await stripeHelper.syncSubscriptionToStripe(updatedSubscription);
        } catch (stripeError) {
          logger.error("Error syncing with Stripe:", stripeError);
          // Continue with the response even if Stripe sync fails
        }
      }

      // Format the response
      const { aiModels, ...subscriptionData } = updatedSubscription;
      const formattedSubscription = {
        ...subscriptionData,
        aiModels: aiModels.map((relation) => relation.aiModel),
      };

      return res.status(200).json({
        success: true,
        message: messages.SUBSCRIPTION_UPDATED_SUCCESSFULLY,
        data: formattedSubscription,
      });
    } catch (error) {
      logger.error("Error updating subscription:", error);
      return res.status(500).json({
        success: false,
        message: messages.NOT_UPDATE,
        error: error.message,
      });
    }
  }
  // Delete a subscription
  async deleteSubscription(req, res) {
    try {
      const { id } = req.params;

      // Check if subscription exists
      const existingSubscription = await prisma.subscription.findUnique({
        where: {
          id: parseInt(id),
        },
      });

      if (!existingSubscription) {
        return res.status(404).json({
          success: false,
          message: messages.SUBSCRIPTION_NOT_FOUND,
        });
      }

      // A plan that users have (or had) can't be deleted without losing their
      // subscription and payment records, so hide it from the pricing page.
      const holders = await prisma.userSubscription.count({
        where: { subscriptionId: existingSubscription.id },
      });
      if (holders > 0) {
        await prisma.subscription.update({
          where: { id: existingSubscription.id },
          data: { isVisible: false },
        });
        return res.status(200).json({
          success: true,
          hidden: true,
          message: `This plan is used by ${holders} subscription(s), so it was hidden instead of deleted. Existing subscribers keep it.`,
        });
      }

      // Delete subscription
      await prisma.subscription.delete({
        where: {
          id: parseInt(id),
        },
      });

      return res.status(200).json({
        success: true,
        message: messages.SUBSCRIPTION_DELETED_SUCCESSFULLY,
      });
    } catch (error) {
      logger.error("Error deleting subscription:", error);
      return res.status(500).json({
        success: false,
        message: messages.FAILED_TO_DELETE,
        error: error.message,
      });
    }
  }

  // ---------- new
  async assignTrialSubscription(req, res) {
    try {
      const { userId } = req.body;

      if (!userId) {
        return res.status(400).json({
          success: false,
          message: "User ID is required",
        });
      }

      // Find user
      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      // Find trial subscription
      const trialSubscription = await prisma.subscription.findFirst({
        where: {
          isTrialPlan: true,
        },
      });

      if (!trialSubscription) {
        return res.status(404).json({
          success: false,
          message: "Trial subscription not found",
        });
      }

      // Check if user already has this subscription
      const existingUserSubscription = await prisma.userSubscription.findUnique(
        {
          where: {
            userId_subscriptionId: {
              userId: parseInt(userId),
              subscriptionId: trialSubscription.id,
            },
          },
        }
      );

      if (existingUserSubscription) {
        return res.status(400).json({
          success: false,
          message: "User already has a trial subscription",
        });
      }

      // Calculate expiration date (trial duration in days)
      const expiresAt = new Date();
      expiresAt.setDate(
        expiresAt.getDate() + (trialSubscription.durationDays || 7)
      );

      // Create user subscription
      const userSubscription = await prisma.userSubscription.create({
        data: {
          userId: parseInt(userId),
          subscriptionId: trialSubscription.id,
          active: true,
          renewalType: "NONE",
          expiresAt,
        },
      });

      // Update user's total tokens
      const currentTokens = user.totalTokens || 0;
      const newTotalTokens = currentTokens + trialSubscription.tokens;

      await prisma.user.update({
        where: { id: parseInt(userId) },
        data: { totalTokens: newTotalTokens },
      });

      return res.status(200).json({
        success: true,
        message: "Trial subscription assigned successfully",
        data: {
          subscriptionName: trialSubscription.name,
          tokensAdded: trialSubscription.tokens,
          expiresAt,
          newTotalTokens,
        },
      });
    } catch (error) {
      logger.error("Error assigning trial subscription:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to assign trial subscription",
        error: error.message,
      });
    }
  }
  async assignSubscriptionToUser(req, res) {
    try {
      const { userId, subscriptionId } = req.body;
      if (!userId || !subscriptionId) {
        return res.status(400).json({
          success: false,
          message: "User ID and Subscription ID are required",
        });
      }

      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
        include: {
          subscriptions: {
            where: { active: true },
            include: { subscription: true },
          },
        },
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const subscription = await prisma.subscription.findUnique({
        where: { id: parseInt(subscriptionId) },
      });

      if (!subscription) {
        return res.status(404).json({
          success: false,
          message: "Subscription not found",
        });
      }

      const uid = parseInt(userId);
      const sid = parseInt(subscriptionId);
      const existingUserSubscription = await prisma.userSubscription.findUnique({
        where: { userId_subscriptionId: { userId: uid, subscriptionId: sid } },
      });

      if (
        existingUserSubscription?.active &&
        (!existingUserSubscription.expiresAt || existingUserSubscription.expiresAt > new Date())
      ) {
        return res.status(400).json({
          success: false,
          message: `User already has an active "${subscription.name}" subscription`,
        });
      }

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + (subscription.durationDays || 30));
      const currentPeriodEnd = new Date(expiresAt);
      const renewalType = subscription.isTrialPlan
        ? "NONE"
        : subscription.renewalType || "MONTHLY";

      // All in one transaction. A manual grant always ADDS the plan's
      // credits (it never replaces credits the user bought) and is recorded
      // as a $0 "manual" transaction so it shows on the Sales page.
      const userSubscription = await prisma.$transaction(async (tx) => {
        const fields = {
          active: true,
          renewalType,
          expiresAt,
          currentPeriodEnd,
          // For manual assignments, we don't have Stripe data
          stripeSubscriptionId: null,
          stripeSubscriptionStatus: null,
        };
        const userSub = await tx.userSubscription.upsert({
          where: { userId_subscriptionId: { userId: uid, subscriptionId: sid } },
          create: { userId: uid, subscriptionId: sid, ...fields },
          update: fields,
        });

        await tx.user.update({
          where: { id: uid },
          data: { totalTokens: { increment: subscription.tokens } },
        });

        if (!subscription.isTrialPlan) {
          await tx.userSubscription.updateMany({
            where: { userId: uid, id: { not: userSub.id }, active: true },
            data: { active: false },
          });
        }

        await tx.transaction.create({
          data: {
            userId: uid,
            userSubscriptionId: userSub.id,
            paymentIntentId: `manual-by-admin-${req.user?.id ?? "unknown"}-${Date.now()}`,
            amount: 0,
            status: "manual",
            subscriptionName: subscription.name,
            tokens: subscription.tokens,
            renewalType,
          },
        });
        return userSub;
      });

      // Get updated user data
      const updatedUser = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
      });

      return res.status(200).json({
        success: true,
        message: `"${subscription.name}" assigned successfully to ${user.name}`,
        data: {
          userSubscriptionId: userSubscription.id,
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          subscriptionName: subscription.name,
          subscriptionType: subscription.planType,
          tokensAdded: subscription.tokens,
          expiresAt,
          currentPeriodEnd,
          renewalType,
          newTotalTokens: updatedUser.totalTokens,
          isTrialPlan: subscription.isTrialPlan,
          carryOverTokens: subscription.carryOverTokens,
        },
      });
    } catch (error) {
      logger.error("Error assigning subscription to user:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to assign subscription to user",
        error: error.message,
      });
    }
  }
  async syncAllSubscriptionsWithStripe(req, res) {
    try {
      // Only allow admin users to perform this action
      if (req.user.role !== "admin") {
        return res.status(403).json({
          success: false,
          message: "Only administrators can perform this action",
        });
      }

      // Get all non-trial subscriptions
      const subscriptions = await prisma.subscription.findMany({
        where: {
          isTrialPlan: false,
        },
      });

      // Sync each subscription with Stripe
      const results = [];
      for (const subscription of subscriptions) {
        try {
          await stripeHelper.syncSubscriptionToStripe(subscription);
          results.push({
            id: subscription.id,
            name: subscription.name,
            status: "synced",
          });
        } catch (error) {
          results.push({
            id: subscription.id,
            name: subscription.name,
            status: "failed",
            error: error.message,
          });
        }
      }

      return res.status(200).json({
        success: true,
        message: "Subscription sync completed",
        data: results,
      });
    } catch (error) {
      logger.error("Error syncing subscriptions:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to sync subscriptions with Stripe",
        error: error.message,
      });
    }
  }
}

export default new SubscriptionController();
