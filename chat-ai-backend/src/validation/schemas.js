import { z } from "zod";

// Request body schemas. Objects are "loose" (unknown keys pass through) so
// validation only rejects malformed input and never breaks existing clients.
// The main job is type safety: values passed straight into Prisma `where`
// clauses must be plain strings/numbers, never objects (operator injection).

const email = z.string().trim().email().max(254);
const password = z.string().min(1).max(200);
const newPassword = z.string().min(8, "Password must be at least 8 characters").max(200);
const id = z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]);
const optionalId = id.nullish().or(z.literal(""));
const code = z.union([z.string().max(20), z.number().int()]);
const referral = z.string().max(64).nullish();
// Blank or null means "not given" (keep the current value), never 0
const blankToUndefined = (v) => (v === "" || v === null ? undefined : v);
const price = z.preprocess(
  blankToUndefined,
  z.coerce.number().finite().min(0, "Cost cannot be negative").max(100_000).optional()
);
const margin = z.preprocess(
  blankToUndefined,
  z.coerce.number().finite().positive("Margin must be more than 0").max(1000).optional()
);
const modelFields = {
  key: z.string().trim().max(500).optional(),
  model: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(100).optional(),
  url: z.string().trim().max(500).nullish(),
  isAvailable: z.boolean().optional(),
  guestAllowed: z.boolean().optional(),
  inputCostPer1MTokens: price,
  outputCostPer1MTokens: price,
  marginMultiplier: margin,
};

export const schemas = {
  register: z.looseObject({
    name: z.string().trim().min(1).max(100),
    email,
    password: newPassword,
    referredByUserId: referral,
  }),
  login: z.looseObject({ email, password }),
  googleLogin: z.looseObject({
    idToken: z.string().min(1).max(5000),
    referredByUserId: referral,
  }),
  verifyEmail: z.looseObject({ userId: id, code }),
  emailOnly: z.looseObject({ email }),
  resetPassword: z.looseObject({ userId: id, code, newPassword }),
  changePassword: z.looseObject({ currentPassword: password, newPassword }),
  updateProfile: z.looseObject({ name: z.string().trim().min(1).max(100) }),

  chat: z.looseObject({
    content: z.string().max(50_000).nullish(),
    models: z.array(z.string().min(1).max(100)).max(10).optional(),
    userId: id,
    chatId: optionalId,
    conversationId: optionalId,
    conversationTitle: z.string().max(200).nullish(),
    mergeResponse: z.boolean().optional(),
    mergeExistingResponses: z.boolean().optional(),
    isEditMode: z.boolean().optional(),
    editMessageId: optionalId,
    webSearchEnabled: z.boolean().optional(),
    thinkEnabled: z.boolean().optional(),
    // Names this message so the Stop button can end it
    requestId: z.string().min(1).max(100).optional(),
    files: z
      .array(z.looseObject({ filename: z.string().min(1).max(255) }))
      .max(5)
      .optional(),
  }),

  stopChat: z.looseObject({ requestId: z.string().min(1).max(100) }),

  createConversation: z.looseObject({
    userId: id,
    title: z.string().trim().min(1).max(200),
  }),
  updateConversation: z.looseObject({ title: z.string().trim().min(1).max(200) }),

  createModel: z.looseObject({
    ...modelFields,
    key: z.string().trim().min(1, "API key is required").max(500),
    model: z.string().trim().min(1, "Model id is required").max(200),
    name: z.string().trim().min(1, "Name is required").max(100),
  }),
  updateModel: z.looseObject(modelFields),

  guestChat: z.looseObject({
    content: z.string().trim().min(1, "Please type a message").max(4000),
    models: z.array(z.string().min(1).max(100)).min(1, "Pick a model").max(2, "Guests can use up to 2 models at once"),
    history: z
      .array(
        z.looseObject({
          role: z.enum(["user", "assistant"]),
          content: z.string().max(8000),
        })
      )
      .max(20)
      .optional(),
  }),
  adjustCredits: z.looseObject({
    amount: z.coerce
      .number()
      .finite()
      .refine((n) => n !== 0, "Enter an amount other than 0")
      .refine((n) => Math.abs(n) <= 100_000_000, "Amount is too large"),
  }),
  setBanned: z.looseObject({ banned: z.boolean() }),
  adminSettings: z.looseObject({
    guestDailyLimit: z.coerce.number().int().min(0).max(1000).optional(),
  }),

  tokenPricing: z.looseObject({
    creditsPerDollar: z.coerce.number().positive().max(1_000_000),
  }),

  checkoutSession: z.looseObject({
    userId: id,
    subscriptionId: id,
    renewalType: z.enum(["MONTHLY", "YEARLY"]),
  }),
  completeCheckout: z.looseObject({ sessionId: z.string().min(1).max(255) }),
};

// Express middleware: 400 with the list of problems when the body is invalid
export const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    return res.status(400).json({
      success: false,
      status: false,
      message: "Invalid request",
      errors: result.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    });
  }
  req.body = result.data;
  next();
};
