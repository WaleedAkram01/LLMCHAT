import prisma from "../config/prisma.js";
import { stripe } from "../config/stripe.js";
import stripeHelper from "../utils/stripeHelper.js";
import { sendInvoiceEmail } from "../services/emailService.js";
import logger from "../utils/logger.js";

// Uses Stripe's period end when present, otherwise one billing period from now
const periodEndFrom = (unixSeconds, renewalType) => {
  const fromStripe = unixSeconds ? new Date(unixSeconds * 1000) : null;
  if (fromStripe && !isNaN(fromStripe.getTime())) return fromStripe;
  const end = new Date();
  if (renewalType === "YEARLY") end.setFullYear(end.getFullYear() + 1);
  else end.setDate(end.getDate() + 30);
  return end;
};

// Records a payment and credits its tokens exactly once per payment
// reference (checkout session or invoice id). Returns the new transaction, or
// null if this payment was already credited. Serializable isolation stops the
// success page and the webhook from both crediting; serialization failures
// are retried so a real payment is never dropped.
const creditTokensOnce = async (paymentRef, data) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const existing = await tx.transaction.findFirst({
            where: { paymentIntentId: paymentRef },
          });
          if (existing) return null;

          const created = await tx.transaction.create({
            data: { ...data, paymentIntentId: paymentRef, status: "completed" },
          });
          await tx.user.update({
            where: { id: data.userId },
            data: { totalTokens: { increment: data.tokens } },
          });
          return created;
        },
        { isolationLevel: "Serializable" }
      );
    } catch (error) {
      if (error.code !== "P2034" || attempt >= 5) throw error;
    }
  }
};

class PurchaseController {
  constructor() {
    // Methods are passed to Express as bare references
    this.completeSubscriptionPurchase = this.completeSubscriptionPurchase.bind(this);
    this.handleWebhook = this.handleWebhook.bind(this);
  }

  // Create a subscription checkout session
  async createSubscriptionSession(req, res) {
    try {
      const { userId, subscriptionId, renewalType } = req.body;
      await stripeHelper.syncAllSubscriptionsWithStripe();
      if (!userId || !subscriptionId || !renewalType) {
        return res.status(400).json({
          status: false,
          message:
            "User ID, subscription ID, and renewal type (MONTHLY/YEARLY) are required",
        });
      }

      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
      });

      if (!user) {
        return res.status(404).json({
          status: false,
          message: "User not found",
        });
      }

      const subscription = await prisma.subscription.findUnique({
        where: { id: parseInt(subscriptionId) },
      });

      if (!subscription) {
        return res.status(404).json({
          status: false,
          message: "Subscription not found",
        });
      }

      if (subscription.isTrialPlan) {
        return res.status(400).json({
          status: false,
          message: "Cannot purchase trial subscription",
        });
      }

      let stripePriceId;
      let price = 0;
      if (renewalType === "MONTHLY" && subscription.stripePriceIdMonthly) {
        stripePriceId = subscription.stripePriceIdMonthly;
        price = subscription.priceMonthly;
      } else if (renewalType === "YEARLY" && subscription.stripePriceIdYearly) {
        stripePriceId = subscription.stripePriceIdYearly;
        price = subscription.priceYearly;
      } else {
        return res.status(400).json({
          status: false,
          message: `Selected subscription does not support ${renewalType.toLowerCase()} renewal or price IDs are not set up`,
        });
      }

      let customerId = user.stripeCustomerId;

      if (!customerId) {
        const customer = await stripe.customers.create({
          email: user.email,
          name: user.name || "User",
          metadata: {
            userId: userId,
          },
        });

        customerId = customer.id;

        await prisma.user.update({
          where: { id: parseInt(userId) },
          data: { stripeCustomerId: customerId },
        });
      }

      const successUrl = `${process.env.FRONTEND_URL}/payment-success?session_id={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${process.env.FRONTEND_URL}/payment-cancel`;
      const session = await stripe.checkout.sessions.create({
        customer: customerId,
        payment_method_types: ["card"],
        line_items: [
          {
            price: stripePriceId,
            quantity: 1,
          },
        ],
        mode: "subscription",
        success_url: successUrl,
        cancel_url: cancelUrl,
        metadata: {
          userId: userId,
          subscriptionId: subscriptionId,
          subscriptionName: subscription.name,
          tokens: subscription.tokens.toString(),
          renewalType: renewalType,
        },
      });

      return res.status(200).json({
        status: true,
        message: "Checkout session created",
        data: {
          sessionId: session.id,
          sessionUrl: session.url,
          subscriptionName: subscription.name,
          price: price,
          renewalType: renewalType,
        },
      });
    } catch (error) {
      logger.error("Error creating checkout session:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to create checkout session",
        error: error.message,
      });
    }
  }

  async completeSubscriptionPurchase(req, res) {
    try {
      const { sessionId } = req.body;

      if (!sessionId) {
        return res.status(400).json({
          status: false,
          message: "Session ID is required",
        });
      }

      const session = await stripe.checkout.sessions.retrieve(sessionId, {
        expand: ["subscription"],
      });

      if (session.status !== "complete") {
        return res.status(400).json({
          status: false,
          message: "Payment has not been completed successfully",
        });
      }
      const userId = parseInt(session.metadata.userId);
      if (req.user.role !== "admin" && userId !== req.user.id) {
        return res.status(403).json({
          status: false,
          message: "This checkout session belongs to another user",
        });
      }

      const { code, body } = await this.fulfillCheckoutSession(session);
      return res.status(code).json(body);
    } catch (error) {
      logger.error("Error completing subscription purchase:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to complete subscription purchase",
        error: error.message,
      });
    }
  }
  // Activates the plan for a paid checkout session and credits its tokens
  // once. Shared by the success-page call and the checkout webhook, so
  // whichever arrives first does the work. Returns { code, body }.
  async fulfillCheckoutSession(session) {
    const userId = parseInt(session.metadata.userId);
    const subscriptionId = parseInt(session.metadata.subscriptionId);
    const renewalType = session.metadata.renewalType;
    // Expanded object from the API, or just the id inside webhook payloads
    const stripeSub =
      session.subscription && typeof session.subscription === "object"
        ? session.subscription
        : null;
    const stripeSubscriptionId = stripeSub?.id ?? session.subscription;
    const paymentRef = session.payment_intent || session.id;

    const alreadyProcessed = await prisma.transaction.findFirst({
      where: { paymentIntentId: paymentRef },
    });
    if (alreadyProcessed) {
      return {
        code: 200,
        body: {
          status: true,
          message: "Subscription already activated",
          data: { transaction: alreadyProcessed },
        },
      };
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return { code: 404, body: { status: false, message: "User not found" } };
    }
    const subscription = await prisma.subscription.findUnique({
      where: { id: subscriptionId },
    });
    if (!subscription) {
      return { code: 404, body: { status: false, message: "Subscription not found" } };
    }

    // A paid plan replaces any trial
    await prisma.userSubscription.updateMany({
      where: { userId, subscription: { planType: "TRIAL" } },
      data: { active: false },
    });

    const currentPeriodEnd = periodEndFrom(
      stripeSub?.current_period_end ?? stripeSub?.items?.data?.[0]?.current_period_end,
      renewalType
    );
    const subscriptionData = {
      active: true,
      renewalType,
      stripeSubscriptionId,
      stripeSubscriptionStatus: stripeSub?.status ?? "active",
      currentPeriodEnd,
      expiresAt: currentPeriodEnd,
    };
    const userSubscription = await prisma.userSubscription.upsert({
      where: { userId_subscriptionId: { userId, subscriptionId } },
      update: subscriptionData,
      create: { userId, subscriptionId, ...subscriptionData },
    });

    const subscriptionTokens = subscription.tokens || 0;
    const newTransaction = await creditTokensOnce(paymentRef, {
      userId,
      userSubscriptionId: userSubscription.id,
      amount:
        renewalType === "MONTHLY" ? subscription.priceMonthly : subscription.priceYearly,
      subscriptionName: subscription.name,
      tokens: subscriptionTokens,
      renewalType,
    });

    if (!newTransaction) {
      return {
        code: 200,
        body: { status: true, message: "Subscription already activated" },
      };
    }

    try {
      await sendInvoiceEmail(user, newTransaction, subscription);
    } catch (error) {
      logger.error("Failed to send invoice email:", error);
    }

    return {
      code: 200,
      body: {
        status: true,
        message: "Subscription purchased successfully",
        data: {
          subscriptionName: subscription.name,
          tokensAdded: subscriptionTokens,
          newTotalTokens: (user.totalTokens || 0) + subscriptionTokens,
          renewalType,
          expiresAt: currentPeriodEnd,
        },
      },
    };
  }

  // POST /purchase/webhook (raw body). Stripe retries on non-2xx, so errors
  // after signature verification return 500 on purpose.
  async handleWebhook(req, res) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
      logger.error("STRIPE_WEBHOOK_SECRET is not set");
      return res.status(500).json({ received: false });
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        req.headers["stripe-signature"],
        secret
      );
    } catch {
      return res.status(400).json({ received: false, message: "Invalid signature" });
    }

    try {
      const object = event.data.object;
      switch (event.type) {
        case "checkout.session.completed":
          if (object.mode === "subscription" && object.payment_status === "paid") {
            await this.fulfillCheckoutSession(object);
          }
          break;
        case "invoice.payment_succeeded":
          await this.handleInvoicePaymentSucceeded(object);
          break;
        case "customer.subscription.updated":
          await this.handleSubscriptionUpdated(object);
          break;
        case "customer.subscription.deleted":
          await this.handleSubscriptionCanceled(object);
          break;
        default:
          break;
      }
      return res.status(200).json({ received: true });
    } catch (error) {
      logger.error(`Error handling Stripe event ${event.type}:`, error);
      return res.status(500).json({ received: false });
    }
  }

  async cancelSubscription(req, res) {
    try {
      const { userId, subscriptionId } = req.body;

      if (!userId || !subscriptionId) {
        return res.status(400).json({
          status: false,
          message: "User ID and subscription ID are required",
        });
      }

      // Find user subscription
      const userSubscription = await prisma.userSubscription.findUnique({
        where: {
          userId_subscriptionId: {
            userId: parseInt(userId),
            subscriptionId: parseInt(subscriptionId),
          },
        },
      });

      if (!userSubscription) {
        return res.status(404).json({
          status: false,
          message: "Subscription not found for this user",
        });
      }

      if (!userSubscription.stripeSubscriptionId) {
        return res.status(400).json({
          status: false,
          message: "No active Stripe subscription found",
        });
      }

      // Cancel the subscription in Stripe
      await stripeHelper.cancelSubscription(
        userSubscription.stripeSubscriptionId
      );

      // Update user subscription in database
      await prisma.userSubscription.update({
        where: { id: userSubscription.id },
        data: {
          stripeSubscriptionStatus: "canceled",
          // Don't set active to false immediately as they can still use until end of period
        },
      });

      return res.status(200).json({
        status: true,
        message: "Subscription canceled successfully",
      });
    } catch (error) {
      logger.error("Error canceling subscription:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to cancel subscription",
        error: error.message,
      });
    }
  }
  // Helper method for handling successful invoice payments
  // Renewal payments: extend the period and credit the plan's tokens once.
  // The first payment of a subscription is credited through checkout
  // (fulfillCheckoutSession), so only billing cycles are handled here.
  async handleInvoicePaymentSucceeded(invoice) {
    if (invoice.billing_reason !== "subscription_cycle") return;

    // Older API versions put the id on the invoice, newer ones under parent
    const stripeSubscriptionId =
      invoice.subscription ?? invoice.parent?.subscription_details?.subscription;
    if (!stripeSubscriptionId) return;

    const userSubscription = await prisma.userSubscription.findFirst({
      where: { stripeSubscriptionId },
      include: { subscription: true },
    });
    if (!userSubscription) return;

    const currentPeriodEnd = periodEndFrom(
      invoice.lines?.data?.[0]?.period?.end,
      userSubscription.renewalType
    );
    await prisma.userSubscription.update({
      where: { id: userSubscription.id },
      data: {
        active: true,
        currentPeriodEnd,
        expiresAt: currentPeriodEnd,
        stripeSubscriptionStatus: "active",
      },
    });

    await creditTokensOnce(invoice.id, {
      userId: userSubscription.userId,
      userSubscriptionId: userSubscription.id,
      amount: Math.round((invoice.amount_paid || 0) / 100),
      subscriptionName: userSubscription.subscription.name,
      tokens: userSubscription.subscription.tokens || 0,
      renewalType: userSubscription.renewalType,
    });
  }
  // Helper method for handling updated subscriptions
  async handleSubscriptionUpdated(subscription) {
    try {
      // Find the user subscription
      const userSubscription = await prisma.userSubscription.findFirst({
        where: {
          stripeSubscriptionId: subscription.id,
        },
      });

      if (!userSubscription) return;

      // Properly convert UNIX timestamp to JavaScript Date
      let currentPeriodEnd;
      if (subscription && subscription.current_period_end) {
        currentPeriodEnd = new Date(subscription.current_period_end * 1000);

        // Verify that the date is valid
        if (isNaN(currentPeriodEnd.getTime())) {
          logger.error(
            "Invalid date generated from timestamp:",
            subscription.current_period_end
          );
          // Use a fallback date (30 days from now)
          currentPeriodEnd = new Date();
          // currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);
          if (userSubscription.renewalType === "YEARLY") {
            currentPeriodEnd.setFullYear(currentPeriodEnd.getFullYear() + 1);
          } else {
            currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);
          }
        }
      } else {
        // Fallback if timestamp is missing
        currentPeriodEnd = new Date();
        // currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);
        if (userSubscription.renewalType === "YEARLY") {
          currentPeriodEnd.setFullYear(currentPeriodEnd.getFullYear() + 1);
        } else {
          currentPeriodEnd.setDate(currentPeriodEnd.getDate() + 30);
        }
      }

      // Update user subscription
      await prisma.userSubscription.update({
        where: { id: userSubscription.id },
        data: {
          active: ["active", "trialing"].includes(subscription.status),
          currentPeriodEnd: currentPeriodEnd,
          expiresAt: currentPeriodEnd,
          stripeSubscriptionStatus: subscription.status,
        },
      });
    } catch (error) {
      logger.error("Error handling subscription update:", error);
    }
  }
  // Helper method for handling canceled subscriptions
  async handleSubscriptionCanceled(subscription) {
    try {
      // Find and update the user subscription
      const userSubscription = await prisma.userSubscription.findFirst({
        where: {
          stripeSubscriptionId: subscription.id,
        },
      });

      if (!userSubscription) return;

      await prisma.userSubscription.update({
        where: { id: userSubscription.id },
        data: {
          active: false,
          stripeSubscriptionStatus: "canceled",
        },
      });
    } catch (error) {
      logger.error("Error handling subscription cancellation:", error);
    }
  }

  // Get user's active subscription
  async checkActiveSubscription(req, res) {
    try {
      const { userId } = req.params;

      if (!userId) {
        return res.status(400).json({
          status: false,
          message: "User ID is required",
        });
      }

      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
      });

      if (!user) {
        return res.status(404).json({
          status: false,
          message: "User not found",
        });
      }

      // Find active subscriptions that haven't expired
      const activeSubscriptions = await prisma.userSubscription.findMany({
        where: {
          userId: parseInt(userId),
          active: true,
          OR: [{ expiresAt: { gt: new Date() } }, { expiresAt: null }],
        },
        include: {
          subscription: true,
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      // If there's an active subscription with a Stripe subscription ID, check its status
      if (
        activeSubscriptions.length > 0 &&
        activeSubscriptions[0].stripeSubscriptionId
      ) {
        try {
          await stripeHelper.checkSubscriptionStatus(activeSubscriptions[0]);

          // Refresh the data after check
          const updatedSubscription = await prisma.userSubscription.findUnique({
            where: { id: activeSubscriptions[0].id },
            include: { subscription: true },
          });

          if (updatedSubscription) {
            activeSubscriptions[0] = updatedSubscription;
          }
        } catch (error) {
          logger.error("Error checking subscription status:", error);
        }
      }

      const hasActiveSubscription =
        activeSubscriptions.length > 0 && activeSubscriptions[0].active;

      // Get the current active subscription details
      const currentSubscription = hasActiveSubscription
        ? activeSubscriptions[0]
        : null;

      return res.status(200).json({
        status: true,
        data: {
          hasActiveSubscription,
          subscription: currentSubscription
            ? {
                id: currentSubscription.subscription.id,
                name: currentSubscription.subscription.name,
                planType: currentSubscription.subscription.planType,
                renewalType: currentSubscription.renewalType,
                expiresAt: currentSubscription.expiresAt,
                currentPeriodEnd: currentSubscription.currentPeriodEnd,
                tokens: currentSubscription.subscription.tokens,
                isTrialPlan: currentSubscription.subscription.isTrialPlan,
                stripeSubscriptionStatus:
                  currentSubscription.stripeSubscriptionStatus,
                stripeSubscriptionId: currentSubscription.stripeSubscriptionId,
              }
            : null,
          userTokens: user.totalTokens || 0,
        },
      });
    } catch (error) {
      logger.error("Error checking active subscription:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to check subscription status",
        error: error.message,
      });
    }
  }
  // Get payment history for a user
  async getPaymentHistory(req, res) {
    try {
      const { userId } = req.params;

      if (!userId) {
        return res.status(400).json({
          status: false,
          message: "User ID is required",
        });
      }

      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
      });

      if (!user) {
        return res.status(404).json({
          status: false,
          message: "User not found",
        });
      }

      const transactions = await prisma.transaction.findMany({
        where: { userId: parseInt(userId) },
        orderBy: { purchasedAt: "desc" },
      });

      return res.status(200).json({
        status: true,
        data: transactions,
      });
    } catch (error) {
      logger.error("Error fetching payment history:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to fetch payment history",
        error: error.message,
      });
    }
  }
  // Get all transactions (admin only)
  async getAllTransactions(req, res) {
    try {
      const transactions = await prisma.transaction.findMany({
        include: {
          user: {
            select: {
              email: true,
              name: true,
            },
          },
          userSubscription: {
            include: {
              subscription: {
                select: {
                  name: true,
                  planType: true,
                },
              },
            },
          },
        },
        orderBy: { purchasedAt: "desc" },
      });

      // Format transactions to match the previous structure
      const formattedTransactions = transactions.map((transaction) => ({
        ...transaction,
        userId: transaction.userId,
        userEmail: transaction.user.email || "no email",
        userName: transaction.user.name || "Unknown User",
        planType:
          transaction.userSubscription?.subscription?.planType || "UNKNOWN",
        renewalType: transaction.renewalType || "UNKNOWN",
      }));

      return res.status(200).json({
        status: true,
        message: "All transactions fetched successfully",
        data: formattedTransactions,
      });
    } catch (error) {
      logger.error("Error fetching all transactions:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to fetch transactions",
        error: error.message,
      });
    }
  }
}
export default new PurchaseController();
