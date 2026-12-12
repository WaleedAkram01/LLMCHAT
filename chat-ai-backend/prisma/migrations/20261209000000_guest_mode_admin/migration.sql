-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isBanned" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Subscription" ALTER COLUMN "priceMonthly" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "priceYearly" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "AiModel" ADD COLUMN     "guestAllowed" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "marginMultiplier" SET DEFAULT 2.0;

-- CreateTable
CREATE TABLE "GuestUsage" (
    "id" SERIAL NOT NULL,
    "guestId" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuestUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "GuestUsage_ip_day_idx" ON "GuestUsage"("ip", "day");

-- CreateIndex
CREATE UNIQUE INDEX "GuestUsage_guestId_day_key" ON "GuestUsage"("guestId", "day");

