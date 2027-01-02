// Sets a new password for an admin account. The password is typed in the
// terminal and is not shown on screen, so it never has to be written down
// or pasted anywhere.
// Usage (from chat-ai-backend):  node scripts/setAdminPassword.js admin@gmail.com
// Logged-in admin sessions end, because the password changed.
import readline from "node:readline";
import bcrypt from "bcryptjs";
import "../src/config/env.js";
import prisma from "../src/config/prisma.js";

const askHidden = (question) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => {
      if (text.includes(question)) rl.output.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });

const email = (process.argv[2] || "").trim();
try {
  if (!email) throw new Error("Give the admin's email: node scripts/setAdminPassword.js admin@example.com");
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.role !== "admin") throw new Error(`No admin account with the email ${email}`);

  const first = await askHidden("New password (at least 8 characters, not shown): ");
  if (first.length < 8) throw new Error("The password must be at least 8 characters");
  const second = await askHidden("Type it again: ");
  if (first !== second) throw new Error("The two passwords are not the same. Nothing was changed.");

  await prisma.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(first, 10), passwordChangedAt: new Date() },
  });
  console.log(`Password changed for ${email}. Log in to the admin panel with it.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
