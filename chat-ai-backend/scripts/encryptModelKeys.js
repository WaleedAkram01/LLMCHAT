// Encrypts any plaintext AiModel.key values in place (safe to run repeatedly).
// Requires KEY_ENCRYPTION_SECRET. Usage: npm run encrypt-keys
import "../src/config/env.js";
import prisma from "../src/config/prisma.js";
import { encryptSecret, isEncrypted } from "../src/utils/secretBox.js";

if (!process.env.KEY_ENCRYPTION_SECRET) {
  console.error("Set KEY_ENCRYPTION_SECRET before running this script");
  process.exit(1);
}

const models = await prisma.aiModel.findMany({ select: { id: true, name: true, key: true } });
let updated = 0;
for (const model of models) {
  if (!model.key || isEncrypted(model.key)) continue;
  await prisma.aiModel.update({
    where: { id: model.id },
    data: { key: encryptSecret(model.key) },
  });
  updated++;
  console.log(`Encrypted key for ${model.name}`);
}
console.log(`Done: ${updated} of ${models.length} keys encrypted`);
await prisma.$disconnect();
