import { PrismaClient } from "@prisma/client";
import logger from "../utils/logger.js";

// The Neon database suspends itself when idle, and the first connection after
// that can fail with "Can't reach database server" (P1001) or time out (P1002).
// Those errors mean the query never ran, so it is safe to try again.
const RETRYABLE = new Set(["P1001", "P1002"]);
const ATTEMPTS = 3;

const prisma = new PrismaClient().$extends({
  query: {
    async $allOperations({ model, operation, args, query }) {
      for (let attempt = 1; ; attempt++) {
        try {
          return await query(args);
        } catch (error) {
          if (!RETRYABLE.has(error?.errorCode ?? error?.code) || attempt >= ATTEMPTS) throw error;
          logger.warn(`Database unreachable (${model ?? ""}.${operation}), retry ${attempt}/${ATTEMPTS - 1}`);
          await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        }
      }
    },
  },
});

export default prisma;
