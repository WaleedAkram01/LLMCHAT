-- DropForeignKey
ALTER TABLE "ModelUsageRecord" DROP CONSTRAINT "ModelUsageRecord_chatId_fkey";

-- AlterTable
ALTER TABLE "ModelUsageRecord" ADD COLUMN     "userId" INTEGER,
ALTER COLUMN "chatId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "ModelUsageRecord_userId_idx" ON "ModelUsageRecord"("userId");

-- AddForeignKey
ALTER TABLE "ModelUsageRecord" ADD CONSTRAINT "ModelUsageRecord_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "Chat"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill: who was charged, taken from the chat
UPDATE "ModelUsageRecord" u SET "userId" = c."userId" FROM "Chat" c WHERE c.id = u."chatId" AND u."userId" IS NULL;
