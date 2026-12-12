import { stripe } from "../config/stripe.js";
import prisma from "../config/prisma.js";
import logger from "./logger.js";

class StripeHelper {
  async syncSubscriptionToStripe(subscription) {
    try {
      let stripeProduct;
      // If the subscription already has a Stripe product ID, retrieve it
      if (subscription.stripeProductId) {
        try {
          stripeProduct = await stripe.products.retrieve(
            subscription.stripeProductId
          );
          // Update the product if it exists
          stripeProduct = await stripe.products.update(
            subscription.stripeProductId,
            {
              name: subscription.name,
              description: subscription.description || "",
              metadata: {
                subscriptionId: subscription.id.toString(),
                tokens: subscription.tokens.toString(),
                isTrialPlan: subscription.isTrialPlan.toString(),
              },
            }
          );
        } catch (error) {
          // If the product doesn't exist in Stripe, create a new one
          if (error.code === "resource_missing") {
            stripeProduct = null;
          } else {
            throw error;
          }
        }
      } else {
        // Try to find an existing product with the same name
        const stripeProducts = await stripe.products.list({
          limit: 100,
        });

        stripeProduct = stripeProducts.data.find(
          (product) => product.name === subscription.name
        );
      }
      if (!stripeProduct) {
        stripeProduct = await stripe.products.create({
          name: subscription.name,
          description: subscription.description || "",
          metadata: {
            subscriptionId: subscription.id.toString(),
            tokens: subscription.tokens.toString(),
            isTrialPlan: subscription.isTrialPlan.toString(),
          },
        });
      }

      // Update the subscription with the product ID
      await prisma.subscription.update({
        where: { id: subscription.id },
        data: { stripeProductId: stripeProduct.id },
      });

      if (subscription.priceMonthly) {
        let monthlyPrice;
        if (subscription.stripePriceIdMonthly) {
          try {
            monthlyPrice = await stripe.prices.retrieve(
              subscription.stripePriceIdMonthly
            );

            if (monthlyPrice.unit_amount !== Math.round(subscription.priceMonthly * 100)) {
              monthlyPrice = await stripe.prices.create({
                product: stripeProduct.id,
                unit_amount: Math.round(subscription.priceMonthly * 100),
                currency: "usd",
                recurring: { interval: "month" },
                metadata: {
                  subscriptionId: subscription.id.toString(),
                  renewalType: "MONTHLY",
                },
              });

              await prisma.subscription.update({
                where: { id: subscription.id },
                data: { stripePriceIdMonthly: monthlyPrice.id },
              });
            }
          } catch (error) {
            if (error.code === "resource_missing") {
              monthlyPrice = null;
            } else {
              throw error;
            }
          }
        } else {
          // Try to find an existing price for this product
          const stripePrices = await stripe.prices.list({
            product: stripeProduct.id,
            type: "recurring",
            recurring: { interval: "month" },
            limit: 100,
          });

          monthlyPrice = stripePrices.data.find(
            (price) => price.unit_amount === Math.round(subscription.priceMonthly * 100)
          );

          // Create a new price if none found
          if (!monthlyPrice) {
            monthlyPrice = await stripe.prices.create({
              product: stripeProduct.id,
              unit_amount: Math.round(subscription.priceMonthly * 100),
              currency: "usd",
              recurring: { interval: "month" },
              metadata: {
                subscriptionId: subscription.id.toString(),
                renewalType: "MONTHLY",
              },
            });
          }

          // Update the subscription with the price ID
          await prisma.subscription.update({
            where: { id: subscription.id },
            data: { stripePriceIdMonthly: monthlyPrice.id },
          });
        }
      }

      // Handle yearly price
      if (subscription.priceYearly) {
        let yearlyPrice;

        // If stripePriceIdYearly exists, try to retrieve it
        if (subscription.stripePriceIdYearly) {
          try {
            yearlyPrice = await stripe.prices.retrieve(
              subscription.stripePriceIdYearly
            );

            // If price amount has changed, create a new price
            if (yearlyPrice.unit_amount !== Math.round(subscription.priceYearly * 100)) {
              yearlyPrice = await stripe.prices.create({
                product: stripeProduct.id,
                unit_amount: Math.round(subscription.priceYearly * 100),
                currency: "usd",
                recurring: { interval: "year" },
                metadata: {
                  subscriptionId: subscription.id.toString(),
                  renewalType: "YEARLY",
                },
              });

              // Update the subscription with the new price ID
              await prisma.subscription.update({
                where: { id: subscription.id },
                data: { stripePriceIdYearly: yearlyPrice.id },
              });
            }
          } catch (error) {
            // If the price doesn't exist in Stripe, create a new one
            if (error.code === "resource_missing") {
              yearlyPrice = null;
            } else {
              throw error;
            }
          }
        } else {
          // Try to find an existing price for this product
          const stripePrices = await stripe.prices.list({
            product: stripeProduct.id,
            type: "recurring",
            recurring: { interval: "year" },
            limit: 100,
          });

          yearlyPrice = stripePrices.data.find(
            (price) => price.unit_amount === Math.round(subscription.priceYearly * 100)
          );

          // Create a new price if none found
          if (!yearlyPrice) {
            yearlyPrice = await stripe.prices.create({
              product: stripeProduct.id,
              unit_amount: Math.round(subscription.priceYearly * 100),
              currency: "usd",
              recurring: { interval: "year" },
              metadata: {
                subscriptionId: subscription.id.toString(),
                renewalType: "YEARLY",
              },
            });
          }

          // Update the subscription with the price ID
          await prisma.subscription.update({
            where: { id: subscription.id },
            data: { stripePriceIdYearly: yearlyPrice.id },
          });
        }
      }

      return true;
    } catch (error) {
      logger.error("Error syncing subscription to Stripe:", error);
      throw error;
    }
  }

  async checkSubscriptionStatus(userSubscription) {
    if (!userSubscription.stripeSubscriptionId) return;

    try {
      const stripeSubscription = await stripe.subscriptions.retrieve(
        userSubscription.stripeSubscriptionId,
        {
          expand: ["latest_invoice", "customer", "default_payment_method"],
        }
      );

      // Log subscription data for debugging
      logger.debug("Stripe Subscription Data:", {
        id: stripeSubscription.id,
        status: stripeSubscription.status,
        current_period_end:
          stripeSubscription.current_period_end || "undefined",
      });

      // Determine if subscription is active based on status
      const isActive = ["active", "trialing"].includes(
        stripeSubscription.status
      );

      // Prepare update data with required fields
      const updateData = {
        stripeSubscriptionStatus: stripeSubscription.status,
        active: isActive,
      };

      // Only add date fields if current_period_end exists and is valid
      if (
        stripeSubscription.current_period_end &&
        typeof stripeSubscription.current_period_end === "number"
      ) {
        const periodEndDate = new Date(
          stripeSubscription.current_period_end * 1000
        );

        // Additional validation to ensure we have a valid date
        if (!isNaN(periodEndDate.getTime())) {
          logger.debug(
            "Subscription will renew on:",
            `${periodEndDate.toDateString()} at ${
              periodEndDate.toTimeString().split(" ")[0]
            } (local time)`
          );

          // Add date fields to update data
          updateData.currentPeriodEnd = periodEndDate;
          updateData.expiresAt = periodEndDate;
        } else {
          logger.error(
            "Created an invalid date from timestamp:",
            stripeSubscription.current_period_end
          );
        }
      } else {
        logger.warn(
          "Missing or invalid current_period_end value:",
          stripeSubscription.current_period_end
        );

        if (isActive && stripeSubscription.status === "active") {
          logger.debug(
            "Active subscription without period end - might be a non-recurring subscription"
          );
        }
      }

      // Update the user subscription with available data
      await prisma.userSubscription.update({
        where: { id: userSubscription.id },
        data: updateData,
      });

      return stripeSubscription;
    } catch (error) {
      logger.error("Error checking subscription status:", error);

      // If the subscription doesn't exist in Stripe, mark it as inactive
      if (error.code === "resource_missing") {
        await prisma.userSubscription.update({
          where: { id: userSubscription.id },
          data: {
            active: false,
            stripeSubscriptionStatus: "canceled",
          },
        });
        logger.debug(
          `Subscription ${userSubscription.id} not found in Stripe, marked as canceled`
        );
        return null;
      }

      throw error;
    }
  }

  // Cancel a subscription

  async cancelSubscription(stripeSubscriptionId) {
    try {
      return await stripe.subscriptions.cancel(stripeSubscriptionId);
    } catch (error) {
      logger.error("Error canceling subscription:", error);
      throw error;
    }
  }

  // Sync all subscription plans with Stripe
  async syncAllSubscriptionsWithStripe() {
    try {
      const subscriptions = await prisma.subscription.findMany({
        where: {
          isTrialPlan: false,
        },
      });

      const results = [];
      for (const subscription of subscriptions) {
        try {
          await this.syncSubscriptionToStripe(subscription);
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

      return results;
    } catch (error) {
      logger.error("Error syncing all subscriptions:", error);
      throw error;
    }
  }
}

export default new StripeHelper();
