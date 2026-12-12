// One-time fix: Google accounts used to get a password that was the hash of
// their Firebase UID (not a secret). Clear those so the account is Google-only.
// A Google user who later set a real password (forgot-password flow) keeps it.
// Usage: node scripts/clearGooglePasswords.js
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const users = await prisma.user.findMany({
  where: { googleId: { not: null }, NOT: { password: "" } },
  select: { id: true, googleId: true, password: true },
});

let cleared = 0;
for (const u of users) {
  if (await bcrypt.compare(u.googleId, u.password)) {
    await prisma.user.update({ where: { id: u.id }, data: { password: "" } });
    cleared++;
  }
}
console.log(`Google accounts checked: ${users.length}, UID passwords cleared: ${cleared}`);
await prisma.$disconnect();
