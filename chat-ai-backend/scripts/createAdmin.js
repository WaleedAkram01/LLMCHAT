// Creates (or promotes) an admin account.
// Usage: node scripts/createAdmin.js <email> <password> [name]
import "../src/config/env.js";
import bcrypt from "bcryptjs";
import prisma from "../src/config/prisma.js";

const [email, password, name = "Admin"] = process.argv.slice(2);

if (!email || !password) {
  console.error("Usage: node scripts/createAdmin.js <email> <password> [name]");
  process.exit(1);
}
if (password.length < 8) {
  console.error("Password must be at least 8 characters");
  process.exit(1);
}

const hashedPassword = await bcrypt.hash(password, 10);

const admin = await prisma.user.upsert({
  where: { email },
  update: { role: "admin", password: hashedPassword, emailVerified: true },
  create: {
    name,
    email,
    password: hashedPassword,
    emailVerified: true,
    role: "admin",
  },
});

console.log(`Admin ready: ${admin.email} (id ${admin.id})`);
await prisma.$disconnect();
