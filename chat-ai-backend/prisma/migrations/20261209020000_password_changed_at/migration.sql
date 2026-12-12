-- Tokens issued before this moment are refused (set when the password changes)
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);
