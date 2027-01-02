import "./src/config/env.js";
import prisma from "./src/config/prisma.js";
import openAIService from "./src/services/openAIService.js";
import { decryptSecret } from "./src/utils/secretBox.js";
import aiController from "./src/controllers/aiController.js";
const rows = await prisma.aiModel.findMany({ where: { isAvailable: false }, orderBy: { id: "asc" } });
for (const r of rows) {
  const usage = {};
  try {
    const out = await openAIService.generateOutput("Reply with one short sentence: what is 2+2?", r.model, decryptSecret(r.key), r.url, [], r.name, false, [], null, usage);
    console.log("OK ", r.id, r.name, r.model, JSON.stringify(usage), JSON.stringify(out.slice(0, 50)));
  } catch (e) { console.log("ERR", r.id, r.name, r.model, e.status, aiController.describeProviderError(e), "|", String(e.message).slice(0, 140)); }
}
await prisma.$disconnect();
