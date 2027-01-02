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

      // One price per billing period. Stripe prices can't be edited, so a
      // changed amount (or a price that no longer exists) gets a new one.
      const periods = [
        ["MONTHLY", "month", subscription.priceMonthly, "stripePriceIdMonthly"],
        ["YEARLY", "year", subscription.priceYearly, "stripePriceIdYearly"],
      ];
      for (const [renewalType, interval, amount, field] of periods) {
        if (!amount) continue;
        const unitAmount = Math.round(amount * 100);
        const fits = (price) => price.active && price.unit_amount === unitAmount;

        let price = null;
        if (subscription[field]) {
          try {
            price = await stripe.prices.retrieve(subscription[field]);
          } catch (error) {
            if (error.code !== "resource_missing") throw error;
          }
        }
        if (price && fits(price)) continue;

        const existing = await stripe.prices.list({
          product: stripeProduct.id,
          active: true,
          type: "recurring",
          recurring: { interval },
          limit: 100,
        });
        price =
          existing.data.find(fits) ??
          (await stripe.prices.create({
            product: stripeProduct.id,
            unit_amount: unitAmount,
            currency: "usd",
            recurring: { interval },
            metadata: { subscriptionId: subscription.id.toString(), renewalType },
          }));
        await prisma.subscription.update({
          where: { id: subscription.id },
          data: { [field]: price.id },
        });
      }

      return true;
    } catch (error) {
      logger.error("Error syncing subscription to Stripe:", error);
      throw error;
    }
  }
}

export default new StripeHelper();
