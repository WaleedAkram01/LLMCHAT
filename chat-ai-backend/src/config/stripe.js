import Stripe from "stripe";
const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

// STRIPE_API_BASE (e.g. http://127.0.0.1:4011) points the client at the mock
// Stripe server of the E2E tests. Never set it on a real server.
const testBase = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;

export const stripe = new Stripe(
  stripeSecretKey,
  testBase
    ? {
        protocol: testBase.protocol.replace(":", ""),
        host: testBase.hostname,
        port: testBase.port,
        maxNetworkRetries: 0,
      }
    : undefined
);
