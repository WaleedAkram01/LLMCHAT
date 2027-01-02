-- Credits that came from the current plan are replaced on renewal or plan change
ALTER TABLE "User" ADD COLUMN "planCredits" DOUBLE PRECISION NOT NULL DEFAULT 0.0;
ALTER TABLE "ModelUsageRecord" ADD COLUMN "planCreditsCharged" DOUBLE PRECISION NOT NULL DEFAULT 0.0;
-- Cancel at the end of the period, and a cheaper plan waiting for the renewal
ALTER TABLE "UserSubscription" ADD COLUMN "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "UserSubscription" ADD COLUMN "pendingSubscriptionId" INTEGER;
-- One payment can be credited only once
CREATE UNIQUE INDEX "Transaction_paymentIntentId_key" ON "Transaction"("paymentIntentId");
