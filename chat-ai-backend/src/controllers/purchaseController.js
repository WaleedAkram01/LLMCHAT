import prisma from "../config/prisma.js";
import { stripe } from "../config/stripe.js";
import {
  BillingError,
  billingPortalUrl,
  changePlan,
  ensurePrice,
  expireOpenCheckouts,
  getOrCreateCustomer,
  invoiceSubscriptionId,
  quoteChange,
  runningPaidPlan,
  setCancelAtPeriodEnd,
  syncCustomer,
  syncSubscription,
} from "../services/billing.js";
import { getPlanAccess } from "../services/planAccess.js";
import { creditsFor } from "../services/planCredits.js";
import logger from "../utils/logger.js";

// The user's own id. An admin may act for someone else (selfOnly checks it).
const targetUserId = (req) => parseInt(req.body?.userId ?? req.user.id);

const fail = (res, error, message) => {
  if (error instanceof BillingError) {
    return res
      .status(error.status)
      .json({ status: false, message: error.message, ...error.extra });
  }
  logger.error(`${message}:`, error);
  return res.status(500).json({ status: false, message, error: error.message });
};

// The parts of a quote the browser needs
const publicQuote = ({ plan, row, ...quote }) => quote;

class PurchaseController {
  // POST /purchase/create-subscription-session: first paid plan
  async createSubscriptionSession(req, res) {
    try {
      const { subscriptionId, renewalType } = req.body;
      const user = await prisma.user.findUnique({ where: { id: targetUserId(req) } });
      if (!user) return res.status(404).json({ status: false, message: "User not found" });

      // Asks Stripe, not only our database: a payment may not have reached us
      await syncCustomer(user);
      if (await runningPaidPlan(user.id)) {
        throw new BillingError(409, "You already have a paid plan. Change it instead of buying a second one.", {
          useChangePlan: true,
        });
      }

      const { plan, price } = await quoteChange(user, parseInt(subscriptionId), renewalType);
      const priceId = await ensurePrice(plan, renewalType);
      const customerId = await getOrCreateCustomer(user);
      await expireOpenCheckouts(customerId);

      const metadata = {
        userId: String(user.id),
        subscriptionId: String(plan.id),
        renewalType,
      };
      const session = await stripe.checkout.sessions.create({
        customer: customerId,
        payment_method_types: ["card"],
        line_items: [{ price: priceId, quantity: 1 }],
        mode: "subscription",
        success_url: `${process.env.FRONTEND_URL}/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.FRONTEND_URL}/payment-cancel`,
        metadata,
        subscription_data: { metadata },
      });

      return res.status(200).json({
        status: true,
        message: "Checkout session created",
        data: {
          sessionId: session.id,
          sessionUrl: session.url,
          subscriptionName: plan.name,
          price,
          renewalType,
        },
      });
    } catch (error) {
      return fail(res, error, "Failed to create checkout session");
    }
  }

  // POST /purchase/complete-subscription: the success page. The webhook may
  // have done the work already; the answer is the same either way.
  async completeSubscriptionPurchase(req, res) {
    try {
      const session = await stripe.checkout.sessions.retrieve(req.body.sessionId);
      if (session.status !== "complete" || session.payment_status !== "paid") {
        throw new BillingError(400, "Payment has not been completed successfully");
      }
      if (req.user.role !== "admin" && parseInt(session.metadata?.userId) !== req.user.id) {
        throw new BillingError(403, "This checkout session belongs to another user");
      }

      const result = await syncSubscription(session.subscription);
      const user = await prisma.user.findUnique({
        where: { id: parseInt(session.metadata.userId) },
        select: { totalTokens: true },
      });
      return res.status(200).json({
        status: true,
        message: result?.granted
          ? "Subscription purchased successfully"
          : "Subscription already activated",
        data: {
          subscriptionName: result?.transaction?.subscriptionName,
          tokensAdded: result?.transaction?.tokens,
          renewalType: result?.transaction?.renewalType,
          newTotalTokens: user?.totalTokens ?? 0,
        },
      });
    } catch (error) {
      return fail(res, error, "Failed to complete subscription purchase");
    }
  }

  // POST /purchase/change-plan/preview: what the change costs, without doing it
  async previewPlanChange(req, res) {
    try {
      const user = await prisma.user.findUnique({ where: { id: targetUserId(req) } });
      const quote = await quoteChange(user, parseInt(req.body.subscriptionId), req.body.renewalType);
      return res.status(200).json({ status: true, data: publicQuote(quote) });
    } catch (error) {
      return fail(res, error, "Could not work out the plan change");
    }
  }

  // POST /purchase/change-plan
  async changePlan(req, res) {
    try {
      const quote = await changePlan(
        targetUserId(req),
        parseInt(req.body.subscriptionId),
        req.body.renewalType
      );
      const message = {
        upgrade: quote.delayed
          ? "Payment received. Your new plan will show in a minute."
          : `You are now on ${quote.planName}.`,
        downgrade: `${quote.planName} starts at your next renewal. Nothing was charged.`,
        keep: `You are staying on ${quote.planName}.`,
      }[quote.kind];
      return res.status(200).json({ status: true, message, data: publicQuote(quote) });
    } catch (error) {
      return fail(res, error, "Failed to change the plan. Please try again.");
    }
  }

  async cancelSubscription(req, res) {
    try {
      const row = await setCancelAtPeriodEnd(targetUserId(req), true);
      return res.status(200).json({
        status: true,
        message: "Your plan will not renew. You can use it until the end of the paid period.",
        data: { currentPeriodEnd: row.currentPeriodEnd },
      });
    } catch (error) {
      return fail(res, error, "Failed to cancel subscription");
    }
  }

  async resumeSubscription(req, res) {
    try {
      const row = await setCancelAtPeriodEnd(targetUserId(req), false);
      return res.status(200).json({
        status: true,
        message: "Your plan will renew as usual.",
        data: { currentPeriodEnd: row.currentPeriodEnd },
      });
    } catch (error) {
      return fail(res, error, "Failed to resume subscription");
    }
  }

  async openBillingPortal(req, res) {
    try {
      const user = await prisma.user.findUnique({ where: { id: targetUserId(req) } });
      return res.status(200).json({ status: true, data: { url: await billingPortalUrl(user) } });
    } catch (error) {
      return fail(res, error, "Could not open the card page");
    }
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
      event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
    } catch {
      return res.status(400).json({ received: false, message: "Invalid signature" });
    }

    try {
      const object = event.data.object;
      let subscriptionId = null;
      switch (event.type) {
        case "checkout.session.completed":
          if (object.mode === "subscription") subscriptionId = object.subscription;
          break;
        case "invoice.paid":
        case "invoice.payment_succeeded":
        case "invoice.payment_failed":
          subscriptionId = invoiceSubscriptionId(object);
          break;
        case "customer.subscription.updated":
        case "customer.subscription.deleted":
          subscriptionId = object.id;
          break;
        default:
          break;
      }
      // The event only says "look at this one": the facts come from Stripe
      if (subscriptionId) await syncSubscription(subscriptionId);
      return res.status(200).json({ received: true });
    } catch (error) {
      logger.error(`Error handling Stripe event ${event.type}:`, error);
      return res.status(500).json({ received: false });
    }
  }

  // GET /purchase/check-subscription/:userId: everything the plans page shows
  async checkActiveSubscription(req, res) {
    try {
      const userId = parseInt(req.params.userId);
      let user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) return res.status(404).json({ status: false, message: "User not found" });

      try {
        await syncCustomer(user);
      } catch (error) {
        // Stripe being down must not hide the plan
        logger.error("Error checking subscription status:", error);
      }

      const { userSubscription: current } = await getPlanAccess(prisma, userId);
      user = await prisma.user.findUnique({ where: { id: userId } });
      const plan = current?.subscription;
      const pending = current?.pendingSubscriptionId
        ? await prisma.subscription.findUnique({
            where: { id: current.pendingSubscriptionId },
            select: { id: true, name: true },
          })
        : null;

      return res.status(200).json({
        status: true,
        data: {
          hasActiveSubscription: !!current,
          subscription: current
            ? {
                id: plan.id,
                name: plan.name,
                planType: plan.planType,
                renewalType: current.renewalType,
                expiresAt: current.expiresAt,
                currentPeriodEnd: current.currentPeriodEnd,
                tokens: creditsFor(plan, current.renewalType),
                isTrialPlan: plan.isTrialPlan,
                stripeSubscriptionStatus: current.stripeSubscriptionStatus,
                // Only a plan paid through Stripe can be changed or cancelled
                isPaid: !!current.stripeSubscriptionId,
                cancelAtPeriodEnd: current.cancelAtPeriodEnd,
                pendingPlan: pending,
              }
            : null,
          hasPayments: !!user.stripeCustomerId,
          userTokens: user.totalTokens || 0,
          planCredits: user.planCredits || 0,
        },
      });
    } catch (error) {
      return fail(res, error, "Failed to check subscription status");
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
