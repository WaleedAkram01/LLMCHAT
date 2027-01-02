import openAIService, { supportsWebSearch } from "../services/openAIService.js";
// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import mammoth from "mammoth";
import { resolveUserUpload } from "../routes/uploadRoutes.js";
import logger from "../utils/logger.js";
import { decryptSecret, encryptSecret } from "../utils/secretBox.js";
import { checkPlanForChat, getPlanAccess } from "../services/planAccess.js";
import { stopRequest, watchForStop } from "../services/stopRequests.js";
import {
  MAX_OUTPUT_TOKENS,
  PROMPT_OVERHEAD_TOKENS,
  THINK_NOTE_TOKENS,
  estimateTokens,
  fileTokens,
  historyForModel,
  historyTokens,
  webSearchFeeUsd,
} from "../services/usageLimits.js";

// Provider API keys must never leave the server
const toPublicModel = ({ key, ...model }) => ({
  ...model,
  supportsWebSearch: supportsWebSearch(model.url, model.model),
});

// Admins see only the last 4 characters of a key
const MASK_PREFIX = "••••";
const toAdminModel = ({ key, ...model }) => {
  const plain = key ? decryptSecret(key) : "";
  return { ...model, key: plain ? `${MASK_PREFIX}${plain.slice(-4)}` : "" };
};
const isMaskedKey = (key) =>
  typeof key === "string" && key.startsWith(MASK_PREFIX);

const convertFileToBase64 = async (filePath, originalName) => {
  try {
    const fileBuffer = fs.readFileSync(filePath);
    const mimeType = getMimeType(originalName);

    if (mimeType.startsWith("image")) {
      return await optimizeImageForAPI(fileBuffer, mimeType);
    }

    if (mimeType === "text/plain") {
      return optimizeTextFile(fileBuffer);
    }
    if (mimeType === "application/pdf") {
      logger.debug("pdf called");
      return await processPDF(fileBuffer, originalName);
    }

    if (
      mimeType === "application/msword" ||
      mimeType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
      return await processWordDocument(fileBuffer, originalName);
    }

    if (fileBuffer.length > 1024 * 1024) {
      logger.warn(
        `File ${originalName} is too large (${fileBuffer.length} bytes), skipping`
      );
      return null;
    }
    // logger.debug("************************************************");
    // logger.debug(fileBuffer.toString("base64"));
    // logger.debug("************************************************");

    return fileBuffer.toString("base64");
  } catch (error) {
    logger.error("Error reading file:", error);
    return null;
  }
};

const optimizeImageForAPI = async (imageBuffer, mimeType) => {
  try {
    let processedBuffer = imageBuffer;

    // Compress image if it's too large
    if (imageBuffer.length > 512 * 1024) {
      // 512KB threshold
      logger.debug(`Compressing large image (${imageBuffer.length} bytes)`);

      processedBuffer = await sharp(imageBuffer)
        .resize(1024, 1024, {
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({
          quality: 80,
          progressive: true,
        })
        .toBuffer();

      logger.debug(`Compressed to ${processedBuffer.length} bytes`);
    }

    // Final size check
    if (processedBuffer.length > 1024 * 1024) {
      // 1MB hard limit
      logger.warn(
        "Image still too large after compression, further reducing quality"
      );
      processedBuffer = await sharp(imageBuffer)
        .resize(800, 800, {
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 60 })
        .toBuffer();
    }

    return processedBuffer.toString("base64");
  } catch (error) {
    logger.error("Error optimizing image:", error);
    // Fallback to original if optimization fails
    return imageBuffer.toString("base64");
  }
};

const optimizeTextFile = (textBuffer) => {
  const text = textBuffer.toString("utf-8");

  // Limit text files to 10,000 characters to prevent token explosion
  if (text.length > 10000) {
    logger.error(
      `Text file too long (${text.length} chars), truncating to 10,000 chars`
    );
    return Buffer.from(
      text.substring(0, 10000) + "\n\n[Content truncated due to length]"
    ).toString("base64");
  }

  return textBuffer.toString("base64");
};
const processWordDocument = async (fileBuffer, originalName) => {
  try {
    const mammoth = await import("mammoth");

    const result = await mammoth.extractRawText({ buffer: fileBuffer });
    const text = result.value;

    if (text.length > 15000) {
      logger.debug(
        `Word document ${originalName} text too long (${text.length} chars), truncating to 15,000 chars`
      );
      const truncatedText =
        text.substring(0, 15000) +
        "\n\n[Word document content truncated due to length]";
      return Buffer.from(truncatedText).toString("base64");
    }

    return Buffer.from(text).toString("base64");
  } catch (error) {
    logger.error(`Error processing Word document ${originalName}:`, error);

    if (fileBuffer.length > 1024 * 1024) {
      logger.warn(
        `Word document ${originalName} too large for fallback, skipping`
      );
      return null;
    }
    return fileBuffer.toString("base64");
  }
};
export const processPDF = async (fileBuffer, originalName) => {
  try {
    logger.debug(
      `Processing PDF: ${originalName}, size: ${fileBuffer.length} bytes`
    );

    const pdfExtractModule = await import("pdf.js-extract");
    const PDFExtract = pdfExtractModule.PDFExtract;
    const pdfExtract = new PDFExtract();

    // Ensure we have a proper buffer
    const buffer = Buffer.isBuffer(fileBuffer)
      ? fileBuffer
      : Buffer.from(fileBuffer);

    logger.debug(`Buffer created, size: ${buffer.length} bytes`);

    // Extract text from PDF buffer using pdf.js-extract
    const extractOptions = {
      firstPage: 1,
      lastPage: undefined, // Extract all pages
      password: "", // Add password if needed
      verbosity: -1, // Suppress console output
      normalizeWhitespace: true,
      disableCombineTextItems: false,
    };

    logger.debug("Starting PDF extraction...");

    const data = await new Promise((resolve, reject) => {
      pdfExtract.extractBuffer(buffer, extractOptions, (err, data) => {
        if (err) {
          logger.error("PDF extraction error:", err);
          reject(err);
        } else {
          logger.debug(
            "PDF extraction successful, pages:",
            data?.pages?.length || 0
          );
          resolve(data);
        }
      });
    });

    // Extract text from the structured data
    let text = "";
    let totalItems = 0;

    if (data && data.pages && Array.isArray(data.pages)) {
      logger.debug(`Processing ${data.pages.length} pages`);

      data.pages.forEach((page, pageIndex) => {
        if (page.content && Array.isArray(page.content)) {
          page.content.forEach((item) => {
            if (item.str && typeof item.str === "string") {
              const str = item.str.trim();
              if (str) {
                text += str;

                if (!str.match(/[.!?;:,\s]$/) && !text.endsWith(" ")) {
                  text += " ";
                }
                totalItems++;
              }
            }
          });

          text += "\n\n";
        }
      });
    } else {
      logger.warn("No pages found in PDF data structure");
      logger.debug("PDF data structure:", JSON.stringify(data, null, 2));
    }

    logger.debug(
      `Extracted ${totalItems} text items, total text length: ${text.length}`
    );

    // Clean up the extracted text
    text = text
      .trim()
      .replace(/\s+/g, " ") // Normalize whitespace
      .replace(/\n\s*\n/g, "\n\n"); // Clean up extra line breaks

    // More detailed logging
    logger.debug(`Final text length after cleanup: ${text.length}`);
    logger.debug(`First 200 characters: ${text.substring(0, 200)}`);

    // Check if we got meaningful text
    if (text.length < 50) {
      logger.warn(
        `PDF ${originalName} has minimal text content (${text.length} chars)`
      );
      logger.debug("Full extracted text:", text);

      // Try alternative approach with pdf-parse
      try {
        const pdfParseModule = await import("pdf-parse");
        const pdfParse = pdfParseModule.default;

        logger.debug("Trying pdf-parse as fallback...");
        const pdfData = await pdfParse(buffer);

        if (pdfData.text && pdfData.text.length > text.length) {
          logger.debug(
            `pdf-parse extracted ${pdfData.text.length} characters vs ${text.length} from pdf.js-extract`
          );
          text = pdfData.text.trim();
        }
      } catch (parseError) {
        logger.warn("pdf-parse fallback failed:", parseError.message);
      }

      // If still no meaningful content, return an error message
      if (text.length < 50) {
        const errorMessage = `PDF content could not be extracted properly. File: ${originalName}, Size: ${buffer.length} bytes, Extracted: ${text.length} chars`;
        logger.error(errorMessage);
        return Buffer.from(errorMessage).toString("base64");
      }
    }

    // The extracted text goes to the selected models, which are charged for
    // it like any other prompt. (An earlier version summarised it with an
    // uncharged Gemini call that never worked: it read a field that doesn't
    // exist, so it always fell back to this.)
    const MAX_PDF_CHARS = 15000;
    const pdfText =
      text.length > MAX_PDF_CHARS
        ? text.substring(0, MAX_PDF_CHARS) + "\n\n[PDF content truncated due to length]"
        : text;
    logger.debug(`Returning PDF text: ${pdfText.length} characters`);
    return Buffer.from(pdfText).toString("base64");
  } catch (error) {
    logger.error(`Error processing PDF ${originalName}:`, error);
    logger.error("Stack trace:", error.stack);

    // Return a more informative error message
    const errorMessage = `Failed to process PDF: ${originalName}. Error: ${error.message}`;
    return Buffer.from(errorMessage).toString("base64");
  }
};
const getMimeType = (filename) => {
  const ext = path.extname(filename).toLowerCase();
  const mimeTypes = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".doc": "application/msword",
    ".docx":
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".rtf": "application/rtf",
    ".csv": "text/csv",
    ".json": "application/json",
    ".xml": "application/xml",
    ".html": "text/html",
    ".md": "text/markdown",
  };
  return mimeTypes[ext] || "application/octet-stream";
};

// the below is with pdfjs-extract

// Alternative PDF processing function using pdf-parse (install with: npm install pdf-parse)
export const processPDFAlternative = async (fileBuffer, originalName) => {
  try {
    logger.debug(`Processing PDF with pdf-parse: ${originalName}`);

    const pdfParseModule = await import("pdf-parse");
    const pdfParse = pdfParseModule.default;

    const buffer = Buffer.isBuffer(fileBuffer)
      ? fileBuffer
      : Buffer.from(fileBuffer);

    const data = await pdfParse(buffer);

    logger.debug(
      `Extracted ${data.text.length} characters from ${data.numpages} pages`
    );

    if (data.text.length < 50) {
      logger.warn(`PDF ${originalName} has minimal text content`);
      return Buffer.from(
        "PDF content could not be extracted properly"
      ).toString("base64");
    }

    // Clean up text
    let text = data.text
      .trim()
      .replace(/\s+/g, " ")
      .replace(/\n\s*\n/g, "\n\n");

    // Truncate if too long
    if (text.length > 15000) {
      text =
        text.substring(0, 15000) + "\n\n[PDF content truncated due to length]";
    }

    return Buffer.from(text).toString("base64");
  } catch (error) {
    logger.error(
      `Error processing PDF with pdf-parse ${originalName}:`,
      error
    );
    const errorMessage = `Failed to process PDF: ${originalName}. Error: ${error.message}`;
    return Buffer.from(errorMessage).toString("base64");
  }
};

// The merger's key/model/url come from the AiModel row with this name (the
// same row used for pricing); the values below are only a fallback.
const merger = [
  {
    apiKey: process.env.GROQ_API_KEY,
    model: "openai/gpt-oss-20b",
    url: "https://api.groq.com/openai/v1",
    name: process.env.MERGER_MODEL_NAME || "Groq",
  },
  // {
  //   apiKey: process.env.OPENAI_API_KEY,
  //   model: "gpt-4o",
  //   name: "Chat-Gpt",
  // },
  // {
  //   apiKey: process.env.CLAUDE_API_KEY,
  //   model: "claude-3-7-sonnet-20250219",
  //   url: "https://api.anthropic.com/v1/",
  //   name: "Claude",
  // },
];

// The balance check before a request estimates each call's input from the
// real prompt, files and history, and assumes a full-length answer
// (MAX_OUTPUT_TOKENS), so a user can't receive answers worth more than their
// balance. Actual charges use the usage the provider reports (chargeUsage).
// The think prompt and the merge instructions add about this many tokens:
const THINK_PROMPT_TOKENS = 500;
const MERGE_PROMPT_TOKENS = 600;
// Pages a web search reads are counted as input by the provider
const SEARCH_RESULT_TOKENS = 4000;
const PERPLEXITY_CONFIG = {
  // MADE IT FOR WEB SEARCHING...
  apiKey: process.env.PERPLEXITY_API_KEY,
  url: "https://api.perplexity.ai",
  model: "sonar",
  name: "Perplexity",
};
// Think mode uses the selected models' own database rows (see getResponse).
class AiController {
  constructor() {
    // Bind methods to ensure 'this' refers to the class instance
    this.getResponse = this.getResponse.bind(this);
    this.getAvailableModels = this.getAvailableModels.bind(this);
    this.getModels = this.getModels.bind(this);
    this.mergeResponses = this.mergeResponses.bind(this);
    this.createModel = this.createModel.bind(this);
    this.updateModel = this.updateModel.bind(this);
    this.deleteModel = this.deleteModel.bind(this);
    this.getModelById = this.getModelById.bind(this);
    this.calculateTokenCost = this.calculateTokenCost.bind(this);
    this.chargeUsage = this.chargeUsage.bind(this);
    this.testModel = this.testModel.bind(this);
    this.resolveMergerRecord = this.resolveMergerRecord.bind(this);
  }

  // -------------new
  // extraUsd: a fixed provider fee for this call (a web search), in dollars.
  // It gets the same margin as the tokens.
  async calculateTokenCost(aiModelId, inputTokens, outputTokens, extraUsd = 0) {
    {
      const aiModel = await prisma.aiModel.findUnique({
        where: { id: aiModelId },
      });
      if (!aiModel) {
        throw new Error(`AI Model with ID ${aiModelId} not found`);
      }
      const tokenPricing = await prisma.tokenPricing.findFirst({
        where: { isActive: true },
      });
      if (!tokenPricing) {
        throw new Error("No active token pricing found");
      }
      const inputCost = (inputTokens / 1000000) * aiModel.inputCostPer1MTokens;
      const outputCost =
        (outputTokens / 1000000) * aiModel.outputCostPer1MTokens;
      const extraCost = Number(extraUsd) || 0;
      const totalCost = (inputCost + outputCost + extraCost) * aiModel.marginMultiplier; // for deducation on customer side
      // const tokensCharged = Math.ceil(
      //   totalCost * tokenPricing.creditsPerDollar
      // );
      const tokensCharged = totalCost * tokenPricing.creditsPerDollar;

      return {
        inputCost,
        outputCost,
        extraCost,
        totalCost,
        tokensCharged,
      };
    }
  }

  // Charges a user for one model call using the provider-reported usage.
  // Plan credits are spent first, because they end with the plan.
  // The balance decrement and the usage record are written in one
  // transaction. The user row is locked, so concurrent charges queue up; the
  // balance never goes below zero (the provider call has already happened,
  // so we take what is left rather than refusing).
  // The user pressed Stop: their prompt stays in the chat (marked stopped)
  // but the answers that came in after it are removed and refunded.
  // Only charges made by this request (usage id above lastUsageId) come back:
  // an edited chat also holds the charges of its earlier answers.
  async keepStoppedPrompt(userId, chatId, userMessageId, lastUsageId = 0) {
    try {
      const thisRequest = { chatId, id: { gt: lastUsageId } };
      const charged = await prisma.modelUsageRecord.aggregate({
        where: thisRequest,
        _sum: { tokensCharged: true, planCreditsCharged: true },
      });
      const refund = charged._sum.tokensCharged || 0;
      // Goes back where it came from: plan credits and the rest
      const planRefund = charged._sum.planCreditsCharged || 0;
      const prompt = userMessageId
        ? await prisma.message.findUnique({ where: { id: userMessageId } })
        : null;
      await prisma.$transaction([
        prisma.modelUsageRecord.deleteMany({ where: thisRequest }),
        prisma.message.deleteMany({ where: { chatId, role: { not: "user" } } }),
        ...(prompt
          ? [
              prisma.message.update({
                where: { id: prompt.id },
                data: { metadata: { ...(prompt.metadata || {}), stopped: true } },
              }),
            ]
          : []),
        ...(refund > 0
          ? [prisma.user.update({ where: { id: userId }, data: { totalTokens: { increment: refund }, planCredits: { increment: planRefund } } })]
          : []),
      ]);
      logger.info(`User ${userId} stopped chat ${chatId}: prompt kept, ${refund} credits refunded`);
    } catch (error) {
      logger.error("Could not handle a stopped chat:", error);
    }
  }

  async chargeUsage(userId, chatId, aiModelId, usage, extraUsd = 0) {
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;
    const cost = await this.calculateTokenCost(aiModelId, inputTokens, outputTokens, extraUsd);

    const tokensCharged = await prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw`
        WITH old AS (
          SELECT "totalTokens", "planCredits" FROM "User" WHERE id = ${userId} FOR UPDATE
        )
        UPDATE "User" u
           SET "totalTokens" = GREATEST(old."totalTokens" - ${cost.tokensCharged}, 0),
               "planCredits" = GREATEST(old."planCredits" - ${cost.tokensCharged}, 0)
          FROM old
         WHERE u.id = ${userId}
        RETURNING LEAST(GREATEST(old."totalTokens", 0), ${cost.tokensCharged}) AS charged,
                  LEAST(old."planCredits", ${cost.tokensCharged}) AS "fromPlan"`;
      const amount = Number(row?.charged ?? 0);
      await tx.modelUsageRecord.create({
        data: {
          chatId,
          userId,
          aiModelId,
          inputTokens,
          outputTokens,
          inputCost: cost.inputCost,
          outputCost: cost.outputCost,
          totalCost: cost.totalCost,
          tokensCharged: amount,
          planCreditsCharged: Math.min(Number(row?.fromPlan ?? 0), amount),
        },
      });
      return amount;
    });

    return { inputTokens, outputTokens, ...cost, tokensCharged };
  }
  // Short, user-facing reason for a failed provider call. The raw provider
  // message stays in the server log only.
  describeProviderError(error) {
    const status = error?.status || error?.response?.status;
    const text = String(error?.message || "").toLowerCase();
    // Rate limits first: Groq's "too large / per minute" message also links
    // to its billing page, which must not read as "out of credits"
    if (status === 413 || status === 429 || /rate limit|too many|too large|tokens per (minute|day)|requests per/.test(text))
      return "the provider is busy right now (usage limit reached), please try again in a minute";
    // Then the "out of credits" wording: some providers send it with 401/403
    if (status === 402 || /credit|quota|billing|insufficient|balance|spending limit/.test(text))
      return "the provider account is out of credits";
    if (status === 401 || status === 403 || /api key|unauthori[sz]ed|invalid.*key/.test(text))
      return "its API key is not valid";
    if (/timeout|timed out|ETIMEDOUT|ECONNRESET|ENOTFOUND/i.test(text))
      return "the provider did not respond in time";
    return "the provider returned an error";
  }

  // Store a visible error card for a model that failed, so the user sees what
  // happened instead of the answer silently missing. Nothing is charged.
  async saveFailedResponse(chatId, modelName, error, extraMetadata = {}) {
    const content = `${modelName} could not answer: ${this.describeProviderError(error)}. Please try another model.`;
    try {
      await prisma.message.create({
        data: {
          chatId,
          content,
          role: "assistant",
          metadata: { modelName, error: true, ...extraMetadata },
        },
      });
    } catch (saveError) {
      logger.error("Could not save failed-model message:", saveError);
    }
    return content;
  }

  // The model that merges answers: the row named MERGER_MODEL_NAME (default
  // "Groq") if it is enabled, otherwise the first enabled model. Returns null
  // when no model is enabled.
  async resolveMergerRecord() {
    const preferred = await prisma.aiModel.findFirst({
      where: { name: merger[0].name, isAvailable: true },
    });
    if (preferred?.key) return preferred;
    return prisma.aiModel.findFirst({
      where: { isAvailable: true, NOT: { key: "" } },
      orderBy: { id: "asc" },
    });
  }

  async mergeResponses(userPrompt, responses, usageOut = null) {
    try {
      const record = await this.resolveMergerRecord();
      if (!record) throw new Error("No enabled model is available to merge answers");
      const mergerModel = { apiKey: decryptSecret(record.key), model: record.model, url: record.url };

      // Format responses for the merger
      const responseText = responses
        .map((resp) => `Model: ${resp.name}\nResponse: ${resp.response}`)
        .join("\n\n");

      // Prepare the merging prompt
      const mergingPrompt = `
      Prompt design for combining answers by AI Merging instructions for Al: You have below received several responses from different Al models to the same prompt. Your task is to analyze all the responses, compare their style, content, clarity, and completeness, and then create one optimized, final version of the response. Consider the following: - which parts are the most accurate, logical, and well-formulated, - which elements are repeated and worth preserving, - which parts are unique and enrich the content, avoid errors, repetition, or inconsistencies. ADDITIONAL NOTES: - The final response must be written in the same language as the original responses. - Pay close attention to the original prompt: if it includes specific requirements (e.g., character count, tone, purpose, audience, format), make sure the final version fully adheres to them. - If the target format has strict length limits (e.g., tweets, meta descriptions, headlines), ensure the final version complies with those limits. - If there are no strict constraints (e.g., essays, explanations, articles), the length of the final response should remain within approximately ±20% of the average length of the original Al responses, unless there is a strong reason to deviate. - The final output should be coherent, clear, logically structured, and written in fluent, natural language.
      
      Original User Prompt: ${userPrompt}
      
      AI Responses:
      ${responseText}

      Your merged response:`;

      return await openAIService.generateOutput(
        mergingPrompt,
        mergerModel.model,
        mergerModel.apiKey,
        mergerModel.url,
        [],
        null,
        false,
        [],
        null,
        usageOut
      );
    } catch (error) {
      logger.error("Error merging responses:", error);
      throw new Error("Failed to merge responses: " + error.message);
    }
  }

  async stopResponse(req, res) {
    stopRequest(req.user.id, req.body.requestId);
    return res.status(200).json({ status: true, message: "Stopped", data: null });
  }

  async getResponse(req, res) {
    // Set when the user presses Stop (POST /ai/chat/stop). Closing the tab is
    // not a stop: the answer is still finished and saved.
    const stop = watchForStop(req.user.id, req.body.requestId);
    const untilStop = (work, valueIfStopped) =>
      Promise.race([work, stop.promise.then(() => valueIfStopped)]);
    // Saves and charges one answer. Nothing new is saved after Stop, and the
    // clean-up waits for saves that had already started.
    const saves = [];
    const saveAnswer = async (save) => {
      if (stop.stopped) return undefined;
      const saving = save();
      saves.push(saving.catch(() => {}));
      return saving;
    };
    try {
      const {
        content: initialContent,
        models: requestedModels,
        mergeResponse = false,
        userId,
        chatId,
        conversationId,
        conversationTitle,
        mergeExistingResponses = false,
        isEditMode = false,
        editMessageId = null,
        webSearchEnabled = false,
        thinkEnabled = false, // New parameter
        files = [],
      } = req.body;

      logger.debug(
        `Request received: content=${
          initialContent
            ? initialContent.substring(0, 50) + "..."
            : "merging existing"
        }, mergeResponse=${mergeResponse}, mergeExistingResponses=${mergeExistingResponses}, conversationId=${conversationId}, isEditMode=${isEditMode}, editMessageId=${editMessageId}, webSearchEnabled=${webSearchEnabled}, thinkEnabled=${thinkEnabled}`
      );

      if (!userId) {
        return res.status(400).json({
          status: false,
          message: "User ID is required",
          data: null,
        });
      }

      // Checked before an edit removes the old answers
      if (isEditMode && !requestedModels?.length) {
        return res.status(400).json({
          status: false,
          message: "You must select at least one AI model before prompting",
          data: null,
        });
      }

      const userIdInt = parseInt(userId);
      const conversationIdInt = conversationId ? parseInt(conversationId) : null;

      const user = await prisma.user.findUnique({
        where: { id: userIdInt },
        select: { totalTokens: true },
      });

      if (!user) {
        return res.status(404).json({
          status: false,
          message: "User not found",
          data: null,
        });
      }

      // Plan rules (active, not expired, models included) are enforced here,
      // not only in the UI
      const planProblem = await checkPlanForChat(
        prisma,
        userIdInt,
        mergeExistingResponses ? [] : requestedModels
      );
      if (planProblem) {
        return res.status(planProblem.status).json(planProblem.body);
      }

      if (mergeExistingResponses && !chatId) {
        return res.status(400).json({
          status: false,
          message: "Chat ID is required when merging existing responses",
          data: null,
        });
      }

      let conversation;
      let conversationHistory = [];

      if (conversationIdInt) {
        const existingChats = await prisma.chat.findMany({
          where: { conversationId: conversationIdInt },
          include: {
            messages: {
              orderBy: { createdAt: "asc" },
            },
          },
          orderBy: { createdAt: "asc" },
        });

        logger.debug(
          `Found ${existingChats.length} existing chats for conversation ${conversationIdInt}`
        );
        logger.debug(
          "Existing conversation chats:",
          JSON.stringify(existingChats, null, 2)
        );
        existingChats.forEach((chat) => {
          chat.messages.forEach((message) => {
            // Error cards are for the user only, not context for the models
            if (message.metadata?.error) return;
            // Nor are prompts the user stopped: they have no answer
            if (message.metadata?.stopped) return;
            conversationHistory.push({
              chatId: chat.id,
              role: message.role,
              content: message.content,
              metadata: message.metadata,
              createdAt: message.createdAt,
            });
          });
        });

        logger.debug(
          `Formatted ${conversationHistory.length} messages for conversation history`
        );
      }

      if (conversationIdInt) {
        conversation = await prisma.conversation.findFirst({
          where: {
            id: conversationIdInt,
            userId: userIdInt,
          },
        });

        if (!conversation) {
          return res.status(404).json({
            status: false,
            message: "Conversation not found or doesn't belong to this user",
            data: null,
          });
        }
      }

      let chat;
      if (chatId) {
        chat = await prisma.chat.findUnique({
          where: { id: chatId },
          include: {
            messages: {
              orderBy: { createdAt: "desc" },
              take: mergeExistingResponses ? 10 : 1,
            },
          },
        });

        if (!chat) {
          return res.status(404).json({
            status: false,
            message: "Chat not found",
            data: null,
          });
        }

        if (!conversationId && chat.conversationId) {
          conversation = await prisma.conversation.findUnique({
            where: { id: chat.conversationId },
          });
        }
      } else if (!mergeExistingResponses) {
        if (!conversation) {
          const autoTitle = initialContent
            ? initialContent.split(" ").slice(0, 5).join(" ") + "..."
            : "New Conversation";

          conversation = await prisma.conversation.create({
            data: {
              userId: userIdInt,
              title: conversationTitle || autoTitle,
            },
          });
        }

        chat = await prisma.chat.create({
          data: {
            userId: userIdInt,
            conversationId: conversation.id,
            aiModelId: null,
          },
          include: { messages: true },
        });
      }

      let userMessage = null;
      let promptContent = initialContent;
      let lastUsageId = 0;

      if (isEditMode && conversation) {
        if (editMessageId) {
          // Only a user message inside this (already ownership-checked)
          // conversation may be edited.
          const messageToEdit = await prisma.message.findFirst({
            where: {
              id: editMessageId,
              role: "user",
              chat: { conversationId: conversation.id, userId: userIdInt },
            },
          });

          if (!messageToEdit) {
            return res.status(404).json({
              status: false,
              message: "Message to edit not found or is not a user message",
              data: null,
            });
          }

          userMessage = messageToEdit;

          const allChatsInConversation = await prisma.chat.findMany({
            where: { conversationId: conversation.id },
            select: { id: true },
          });

          const chatIds = allChatsInConversation.map((c) => c.id);

          await prisma.message.deleteMany({
            where: {
              chatId: { in: chatIds },
              createdAt: { gt: messageToEdit.createdAt },
            },
          });

          await prisma.message.update({
            where: { id: messageToEdit.id },
            data: {
              content: initialContent,
              metadata: { ...(messageToEdit.metadata || {}), edited: true, stopped: false },
            },
          });

          userMessage = {
            ...userMessage,
            content: initialContent,
          };

          // The new answers go into the edited prompt's own chat, so the
          // prompt appears once. The empty chat created above isn't needed.
          if (chat && !chatId && chat.id !== messageToEdit.chatId) {
            await prisma.chat.delete({ where: { id: chat.id } }).catch(() => {});
          }
          chat = await prisma.chat.findUnique({
            where: { id: messageToEdit.chatId },
            include: { messages: true },
          });
          const lastUsage = await prisma.modelUsageRecord.findFirst({
            where: { chatId: messageToEdit.chatId },
            orderBy: { id: "desc" },
            select: { id: true },
          });
          lastUsageId = lastUsage?.id ?? 0;

          // Models only see the conversation up to the edited prompt; the
          // answers that came after it were just removed.
          conversationHistory = conversationHistory.filter(
            (m) => m.createdAt && new Date(m.createdAt) < new Date(messageToEdit.createdAt)
          );
        }
      }

      let responses = [];
      let totalTokensNeeded = 0;

      // What each model is sent as history (its own earlier answers, newest
      // first up to the limit), and the estimated size of a prompt.
      const historyFor = (modelName) => historyForModel(conversationHistory, modelName);
      const promptTokens = (text, attached = []) =>
        estimateTokens(text) + fileTokens(attached) + PROMPT_OVERHEAD_TOKENS;

      // UPDATED: Multi-model thinking implementation
      let thinkingResults = {};
      let thinkingModelsUsed = [];

      // Replace the sequential thinking generation loop with this parallel implementation
      if (thinkEnabled && !mergeExistingResponses) {
        // Each selected model "thinks" with its own database row (same key,
        // model and price as its answer). Disabled models are never used.
        const thinkRows = await prisma.aiModel.findMany({
          where: { name: { in: requestedModels || [] }, isAvailable: true },
        });
        const thinkingModelsToUse = thinkRows
          .filter((row) => row.key)
          .map((row) => ({
            apiKey: decryptSecret(row.key),
            url: row.url,
            model: row.model,
            name: row.name,
            record: row,
          }));

        if (thinkingModelsToUse.length === 0) {
          return res.status(400).json({
            status: false,
            message: "Think mode needs at least one available model selected",
            data: null,
          });
        }

        // Calculate total token cost for all thinking operations (in parallel for speed)
        const tokenCostPromises = thinkingModelsToUse.map(
          async (thinkingModel) => {
            const thinkingModelRecord = thinkingModel.record;

            if (thinkingModelRecord) {
              const thinkingCost = await this.calculateTokenCost(
                thinkingModelRecord.id,
                promptTokens(promptContent) + THINK_PROMPT_TOKENS,
                MAX_OUTPUT_TOKENS
              );
              return {
                model: thinkingModel,
                cost: thinkingCost,
                record: thinkingModelRecord,
              };
            }
            return null;
          }
        );

        // Wait for all token cost calculations
        const tokenCostResults = await Promise.all(tokenCostPromises);
        const validTokenCosts = tokenCostResults.filter(
          (result) => result !== null
        );

        let totalThinkingTokensNeeded = 0;
        for (const result of validTokenCosts) {
          totalThinkingTokensNeeded += result.cost.tokensCharged;
        }

        totalTokensNeeded += totalThinkingTokensNeeded;

        // Thinking is charged as it runs, so check the balance for thinking
        // plus the answers now, before any provider call is made.
        const answerEstimates = await Promise.all(
          thinkRows.map((row) =>
            this.calculateTokenCost(
              row.id,
              promptTokens(promptContent) + THINK_NOTE_TOKENS + historyTokens(historyFor(row.name)),
              MAX_OUTPUT_TOKENS
            )
          )
        );
        const thinkPlusAnswers =
          totalThinkingTokensNeeded +
          answerEstimates.reduce((sum, c) => sum + c.tokensCharged, 0);
        if (user.totalTokens < thinkPlusAnswers) {
          return res.status(402).json({
            status: false,
            message: `Insufficient tokens. Need ${thinkPlusAnswers} but only have ${user.totalTokens}`,
            data: null,
          });
        }

        // Generate thinking using all selected models IN PARALLEL
        const thinkingPromises = (stop.stopped ? [] : validTokenCosts).map(
          async ({
            model: thinkingModel,
            cost: thinkingCost,
            record: thinkingModelRecord,
          }) => {
            logger.debug(`Starting thinking process with ${thinkingModel.name}`);

            try {
              // Generate thinking using the current model
              const usage = {};
              const thinkingOutput = await openAIService.generateThinking(
                promptContent,
                thinkingModel,
                usage
              );

              logger.debug(`Completed thinking with ${thinkingModel.name}`);

              await saveAnswer(async () => {
              await this.chargeUsage(
                userIdInt,
                chat.id,
                thinkingModelRecord.id,
                usage
              );

              // Save thinking as a system message
              await prisma.message.create({
                data: {
                  chatId: chat.id,
                  content: thinkingOutput,
                  role: "system",
                  inputTokens: usage.inputTokens,
                  outputTokens: usage.outputTokens,
                  metadata: {
                    modelName: thinkingModel.name,
                    modelId: thinkingModelRecord.id,
                    isThinking: true,
                  },
                },
              });
              });

              return {
                modelName: thinkingModel.name,
                output: thinkingOutput,
                success: true,
              };
            } catch (thinkingError) {
              logger.error(
                `Error generating thinking with ${thinkingModel.name}:`,
                thinkingError
              );
              return {
                modelName: thinkingModel.name,
                error: thinkingError.message,
                success: false,
              };
            }
          }
        );

        // Wait for all thinking operations to complete
        logger.debug(
          `Starting parallel thinking with ${thinkingPromises.length} models`
        );
        const startTime = Date.now();

        const parallelThinkingResults = await untilStop(Promise.all(thinkingPromises), []);

        const endTime = Date.now();
        logger.debug(`Parallel thinking completed in ${endTime - startTime}ms`);

        // Process results
        const successfulThinking = parallelThinkingResults.filter(
          (result) => result.success
        );
        const failedThinking = parallelThinkingResults.filter(
          (result) => !result.success
        );

        // Update thinkingModelsUsed and thinkingResults objects for frontend
        successfulThinking.forEach((result) => {
          thinkingModelsUsed.push(result.modelName);
          // THIS IS THE CRITICAL LINE THAT WAS MISSING - Store in the response object
          thinkingResults[result.modelName] = result.output;
        });

        // Log any failures
        if (failedThinking.length > 0) {
          logger.warn(
            `${failedThinking.length} thinking models failed:`,
            failedThinking.map((f) => `${f.modelName}: ${f.error}`)
          );
        }

        logger.debug(
          `Successfully generated thinking with ${
            successfulThinking.length
          } models: ${successfulThinking.map((r) => r.modelName).join(", ")}`
        );
      }
      // END UPDATED CODE FOR MULTI-MODEL THINKING
      // Process uploaded files
      let processedFiles = [];
      if (files && files.length > 0) {
        logger.debug(`Processing ${files.length} uploaded files...`);

        for (const file of files) {
          try {
            // Only files this user uploaded, resolved inside the uploads dir
            const filePath = resolveUserUpload(file.filename, userIdInt);
            if (!filePath) {
              logger.warn(`Rejected file reference: ${file.filename}`);
              continue;
            }
            const storedName = path.basename(filePath);
            const sizeBytes = fs.statSync(filePath).size;
            const base64Content = await convertFileToBase64(
              filePath,
              storedName
            );
            if (base64Content) {
              const mimeType = getMimeType(storedName);
              if (mimeType.startsWith("image/")) {
                // Calculate approximate token usage for this image
                const estimatedTokens = Math.ceil(
                  (base64Content.length * 0.75) / 4
                ); // Rough estimate
                logger.debug(
                  `Image ${file.originalName}: ~${estimatedTokens} tokens`
                );

                processedFiles.push({
                  type: "image_url",
                  data: base64Content,
                  mimeType: mimeType,
                  filename: file.originalName,
                  url: `/upload/files/${storedName}`,
                  estimatedTokens: estimatedTokens,
                  sizeBytes,
                  image_url: {
                    url: `data:${mimeType};base64,${base64Content}`,
                    detail: "high", // Consider using "low" for large images
                  },
                });
              } else {
                const textContent = Buffer.from(
                  base64Content,
                  "base64"
                ).toString("utf-8");
                const estimatedTokens = Math.ceil(textContent.length / 4); // Rough estimate
                const fileType =
                  mimeType === "application/pdf" ? "pdf_summary" : "text";
                logger.debug(
                  `${
                    fileType === "pdf_summary" ? "pdf summary" : "text file"
                  } ${file.originalName}: ~${estimatedTokens} tokens`
                );

                processedFiles.push({
                  // type: "text",
                  type: "fileType",
                  data: base64Content,
                  textContent: textContent,
                  mimeType: mimeType,
                  // filename: file.filename,
                  filename: file.originalName,

                  url: `/upload/files/${storedName}`,
                  estimatedTokens: estimatedTokens,
                  sizeBytes,
                });
              }
            } else {
              logger.warn(
                `Skipping file ${file.originalName} due to processing error or size limit`
              );
            }
          } catch (error) {
            logger.error(`Error processing file ${file.originalName}:`, error);
          }
        }
      }
      if (mergeExistingResponses) {
        logger.debug("=== MERGE EXISTING RESPONSES DEBUG ===");
        logger.debug("chatId:", chatId);
        logger.debug("conversationId:", conversation?.id);

        // First, let's see what messages exist in the current chat
        const currentChatMessages = await prisma.message.findMany({
          where: { chatId: chatId },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            role: true,
            content: true,
            createdAt: true,
            metadata: true,
          },
        });

        logger.debug(
          "Current chat messages:",
          currentChatMessages.map((m) => ({
            id: m.id,
            role: m.role,
            createdAt: m.createdAt,
            contentPreview: m.content.substring(0, 50) + "...",
            metadata: m.metadata,
          }))
        );

        // Find the latest user message in this specific chat
        const userMessagesInChat = currentChatMessages.filter(
          (msg) => msg.role === "user"
        );
        logger.debug("User messages in chat:", userMessagesInChat.length);

        if (userMessagesInChat.length === 0) {
          return res.status(400).json({
            status: false,
            message:
              "No user message found in this chat to merge responses for",
            data: null,
          });
        }

        // Use the most recent user message in this chat
        userMessage = userMessagesInChat[userMessagesInChat.length - 1];
        logger.debug("Selected user message:", {
          id: userMessage.id,
          createdAt: userMessage.createdAt,
          contentPreview: userMessage.content.substring(0, 50) + "...",
        });

        promptContent = userMessage.content;

        // Now find ALL assistant responses in this chat that came after this user message
        const assistantResponsesInChat = currentChatMessages.filter(
          (msg) =>
            msg.role === "assistant" &&
            new Date(msg.createdAt) > new Date(userMessage.createdAt) &&
            !msg.metadata?.merged &&
            !msg.metadata?.error
        );

        logger.debug(
          "Assistant responses found in chat:",
          assistantResponsesInChat.length
        );
        logger.debug(
          "Assistant responses details:",
          assistantResponsesInChat.map((r) => ({
            id: r.id,
            createdAt: r.createdAt,
            modelName: r.metadata?.modelName,
            contentPreview: r.content.substring(0, 50) + "...",
          }))
        );

        if (assistantResponsesInChat.length < 2) {
          logger.debug(
            "Not enough responses in current chat, checking conversation-wide..."
          );

          // If not enough in current chat, check across the entire conversation
          const allChatsInConversation = await prisma.chat.findMany({
            where: { conversationId: conversation.id },
            select: { id: true },
          });

          const chatIds = allChatsInConversation.map((c) => c.id);
          logger.debug("All chat IDs in conversation:", chatIds);

          const allAssistantResponses = (await prisma.message.findMany({
            where: {
              chatId: { in: chatIds },
              role: "assistant",
              createdAt: { gt: userMessage.createdAt },
              NOT: {
                metadata: {
                  path: ["merged"],
                  equals: true,
                },
              },
            },
            orderBy: {
              createdAt: "asc",
            },
          })).filter((msg) => !msg.metadata?.error);

          logger.debug(
            "All assistant responses across conversation:",
            allAssistantResponses.length
          );

          if (allAssistantResponses.length < 2) {
            return res.status(400).json({
              status: false,
              message: `Not enough model responses to merge (need at least 2, found ${allAssistantResponses.length})`,
              data: null,
            });
          }

          responses = await Promise.all(
            allAssistantResponses.map(async (msg) => {
              const modelName = msg.metadata?.modelName || "Unknown Model";
              const modelId = msg.metadata?.modelId;

              return {
                name: modelName,
                response: msg.content,
                modelId: modelId,
              };
            })
          );
        } else {
          // Use responses from current chat
          responses = await Promise.all(
            assistantResponsesInChat.map(async (msg) => {
              const modelName = msg.metadata?.modelName || "Unknown Model";
              const modelId = msg.metadata?.modelId;

              return {
                name: modelName,
                response: msg.content,
                modelId: modelId,
              };
            })
          );
        }

        logger.debug("Final responses for merge:", responses.length);
        logger.debug("=== END MERGE DEBUG ===");
        const mergerModelRecord = await this.resolveMergerRecord();

        if (mergerModelRecord) {
          const mergerCost = await this.calculateTokenCost(
            mergerModelRecord.id,
            promptTokens(promptContent) +
              MERGE_PROMPT_TOKENS +
              estimateTokens(responses.map((r) => r.response).join("\n")),
            MAX_OUTPUT_TOKENS
          );

          totalTokensNeeded = mergerCost.tokensCharged;
          if (user.totalTokens < totalTokensNeeded) {
            return res.status(402).json({
              status: false,
              message: `Insufficient tokens. Need ${totalTokensNeeded} but only have ${user.totalTokens}`,
              data: null,
            });
          }
        } else {
          return res.status(400).json({
            status: false,
            message: "Merger model  not found or configured",
            data: null,
          });
        }
      }
      // BRANCH: Normal flow for generating new responses OR web search
      else {
        if (webSearchEnabled) {
          // logger.debug("Processing web search request...");

          logger.debug(
            "==================== WEB SEARCH ENABLED ===================="
          );
          logger.debug(`User query: "${promptContent}"`);
          logger.debug(`Requested models: ${JSON.stringify(requestedModels)}`);

          // Get the models requested by the user
          const AIModels = await this.getModels();

          if (!AIModels || AIModels.length === 0) {
            return res.status(500).json({
              status: false,
              message:
                "No AI models available. Please configure models in the database.",
              data: null,
            });
          }

          if (
            !requestedModels ||
            !Array.isArray(requestedModels) ||
            requestedModels.length === 0
          ) {
            return res.status(400).json({
              status: false,
              message: "You must select at least one AI model before prompting",
              data: null,
            });
          }

          // Filter models based on user selection and valid API keys
          const modelsToUse = AIModels.filter(
            (model) => requestedModels.includes(model.name) && model.apiKey
          );

          if (modelsToUse.length === 0) {
            return res.status(400).json({
              status: false,
              message: "No valid AI models selected or API keys not configured",
              data: null,
            });
          }

          // Calculate token costs for all selected models
          const tokenCostPromises = modelsToUse.map(async (AIModel) => {
            const modelRecord = await prisma.aiModel.findFirst({
              where: { name: AIModel.name },
            });

            if (!modelRecord) return { tokensCharged: 0 };

            // A search answer gets no history, but the pages it reads are
            // input, and each search has a fee
            const searches = supportsWebSearch(AIModel.url, AIModel.model);
            const costDetails = await this.calculateTokenCost(
              modelRecord.id,
              promptTokens(promptContent, processedFiles) +
                (Object.keys(thinkingResults).length > 0 ? THINK_NOTE_TOKENS : 0) +
                (searches ? SEARCH_RESULT_TOKENS : 0),
              MAX_OUTPUT_TOKENS,
              searches ? webSearchFeeUsd(AIModel.url) : 0
            );

            return costDetails;
          });

          const tokenCosts = await Promise.all(tokenCostPromises);
          totalTokensNeeded += tokenCosts.reduce(
            (sum, cost) => sum + cost.tokensCharged,
            0
          );

          // Check if user has enough tokens
          if (user.totalTokens < totalTokensNeeded) {
            return res.status(402).json({
              status: false,
              message: `Insufficient tokens. Need ${totalTokensNeeded} but only have ${user.totalTokens}`,
              data: null,
            });
          }

          // Save user message (only if not in edit mode with an existing message)
          if (!isEditMode || !editMessageId) {
            const newUserMessage = await prisma.message.create({
              data: {
                chatId: chat.id,
                content: promptContent,
                role: "user",
                inputTokens: promptTokens(promptContent, processedFiles),
                attachments:
                  processedFiles.length > 0
                    ? processedFiles.map((file) => ({
                        id: file.filename || `file_${Date.now()}`,
                        originalName: file.filename,
                        filename: file.filename,
                        url: file.url || `/upload/files/${file.filename}`,
                        mimetype: file.mimeType,
                        size: file.sizeBytes ?? file.estimatedTokens,
                        type: file.type,
                        uploadedAt: new Date().toISOString(),
                      }))
                    : null,
              },
            });
            userMessage = newUserMessage;
          }

          // Generate web search responses with all selected models
          const promises = (stop.stopped ? [] : modelsToUse).map(async (AIModel) => {
            try {
              logger.debug(`\n🔍 Starting web search with ${AIModel.name}...`);
              logger.debug(
                `URL endpoint: ${AIModel.url || "Default OpenAI endpoint"}`
              );
              logger.debug(`Model used: ${AIModel.model}`);
              // Create enhanced prompt with thinking if available
              let enhancedSearchPrompt = promptContent;
              if (Object.keys(thinkingResults).length > 0) {
                logger.debug(
                  `Using thinking enhancement from ${
                    Object.keys(thinkingResults)[0]
                  }`
                );
                // Use the first available thinking result
                const firstThinkingModelName = Object.keys(thinkingResults)[0];
                const firstThinking = thinkingResults[firstThinkingModelName];
                enhancedSearchPrompt = `
I'm going to help you answer this query: "${promptContent}"

First, here's some analytical thinking about the query to consider:
${firstThinking}

Based on this analysis and your web search capabilities, please provide your best response to the original query.
Make sure to include relevant sources. Address just the original query directly in your response.
`;
              }
              logger.debug(
                `Sending web search request to ${AIModel.name} with isWebSearch=true`
              );
              const usage = {};
              const webSearchResponse = await openAIService.generateOutput(
                enhancedSearchPrompt,
                AIModel.model,
                AIModel.apiKey,
                AIModel.url,
                historyFor(AIModel.name),
                AIModel.name,
                true, // Enable web search flag
                processedFiles,
                conversationId,
                usage
              );
              logger.debug(
                `✅ Received response from ${AIModel.name} web search`
              );
              logger.debug(
                `Response length: ${webSearchResponse.length} characters`
              );

              const hasSourcesSection =
                webSearchResponse.includes("Sources:") ||
                webSearchResponse.includes("## Sources") ||
                webSearchResponse.includes("# Sources");
              logger.debug(
                `Sources section detected: ${hasSourcesSection ? "YES" : "NO"}`
              );
              const searched = supportsWebSearch(AIModel.url, AIModel.model);
              const finalResponse = !searched
                ? webSearchResponse +
                  `\n\n*Note: ${AIModel.name} can't search the web, so this answer comes from the model's own knowledge.*`
                : hasSourcesSection
                ? webSearchResponse
                : webSearchResponse +
                  "\n\n*Note: This response is based on web search results, but specific sources couldn't be identified.*";

              const modelRecord = await prisma.aiModel.findFirst({
                where: { name: AIModel.name },
              });

              if (modelRecord) {
                await saveAnswer(async () => {
                await this.chargeUsage(
                  userIdInt,
                  chat.id,
                  modelRecord.id,
                  usage,
                  searched ? webSearchFeeUsd(AIModel.url) : 0
                );

                await prisma.message.create({
                  data: {
                    chatId: chat.id,
                    content: finalResponse,
                    role: "assistant",
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    metadata: {
                      modelName: AIModel.name,
                      modelId: modelRecord.id,
                      isWebSearch: true,
                      includesSources: hasSourcesSection,
                      thinkEnabled: Object.keys(thinkingResults).length > 0,
                      thinkingModels:
                        thinkingModelsUsed.length > 0
                          ? thinkingModelsUsed.join(", ")
                          : null,
                    },
                  },
                });
                });
              }

              return {
                name: `${AIModel.name} (Web Search)`,
                response: finalResponse,
                // response: webSearchResponse,
                modelId: modelRecord?.id,
              };
            } catch (error) {
              logger.error(`Error with ${AIModel.name} web search:`, error);
              logger.error(`Error stack: ${error.stack}`);

              return {
                name: `${AIModel.name} (Web Search)`,
                response: await saveAnswer(() =>
                  this.saveFailedResponse(chat.id, AIModel.name, error, {
                    isWebSearch: true,
                  })
                ),
                error: true,
              };
            }
          });
          logger.debug("Waiting for all web search responses...");
          responses = await untilStop(Promise.all(promises), []);
          logger.debug(`✅ Received ${responses.length} web search responses`);
          logger.debug(
            "==================== WEB SEARCH COMPLETE ===================="
          );
        } else {
          const AIModels = await this.getModels();

          if (!AIModels || AIModels.length === 0) {
            return res.status(500).json({
              status: false,
              message:
                "No AI models available. Please configure models in the database.",
              data: null,
            });
          }

          if (
            !requestedModels ||
            !Array.isArray(requestedModels) ||
            requestedModels.length === 0
          ) {
            return res.status(400).json({
              status: false,
              message: "You must select at least one AI model before prompting",
              data: null,
            });
          }

          const modelsToUse = AIModels.filter(
            (model) => requestedModels.includes(model.name) && model.apiKey
          );

          if (modelsToUse.length === 0) {
            return res.status(400).json({
              status: false,
              message: "No valid AI models selected or API keys not configured",
              data: null,
            });
          }

          const tokenCostPromises = modelsToUse.map(async (AIModel) => {
            const modelRecord = await prisma.aiModel.findFirst({
              where: { name: AIModel.name },
            });

            if (!modelRecord) return { tokensCharged: 0 };

            const costDetails = await this.calculateTokenCost(
              modelRecord.id,
              promptTokens(promptContent, processedFiles) +
                historyTokens(historyFor(AIModel.name)) +
                (thinkingResults[AIModel.name] ? THINK_NOTE_TOKENS : 0),
              MAX_OUTPUT_TOKENS
            );

            return costDetails;
          });

          const tokenCosts = await Promise.all(tokenCostPromises);
          totalTokensNeeded += tokenCosts.reduce(
            (sum, cost) => sum + cost.tokensCharged,
            0
          );
          if (mergeResponse && modelsToUse.length > 1) {
            const mergerModelRecord = await this.resolveMergerRecord();

            if (mergerModelRecord) {
              // The merger reads every answer, each up to full length
              const mergerCost = await this.calculateTokenCost(
                mergerModelRecord.id,
                promptTokens(promptContent) +
                  MERGE_PROMPT_TOKENS +
                  MAX_OUTPUT_TOKENS * modelsToUse.length,
                MAX_OUTPUT_TOKENS
              );

              totalTokensNeeded += mergerCost.tokensCharged;
            }
          }

          // Check if user has enough tokens
          if (user.totalTokens < totalTokensNeeded) {
            return res.status(402).json({
              status: false,
              message: `Insufficient tokens. Need ${totalTokensNeeded} but only have ${user.totalTokens}`,
              data: null,
            });
          }

          if (!isEditMode || !editMessageId) {
            const newUserMessage = await prisma.message.create({
              data: {
                chatId: chat.id,
                content: promptContent,
                role: "user",
                inputTokens: promptTokens(promptContent, processedFiles),
                attachments:
                  processedFiles.length > 0
                    ? processedFiles.map((file) => ({
                        id: file.filename || `file_${Date.now()}`,
                        originalName: file.filename,
                        filename: file.filename,
                        url: file.url || `/v1/upload/files/${file.filename}`,
                        mimetype: file.mimeType,
                        size: file.sizeBytes ?? file.estimatedTokens,
                        type: file.type,
                        uploadedAt: new Date().toISOString(),
                      }))
                    : null,
              },
            });

            userMessage = newUserMessage;
          }

          const promises = (stop.stopped ? [] : modelsToUse).map(async (AIModel) => {
            try {
              const usage = {};
              let enhancedPrompt = promptContent;
              if (thinkingResults && thinkingResults[AIModel.name]) {
                enhancedPrompt = `
I'm going to help you answer this query: "${promptContent}"

First, here's some analytical thinking about the query to consider:
${thinkingResults[AIModel.name]}

Based on this analysis, please provide your best response to the original query. 
Address just the original query directly in your response - do not include the thinking analysis in your answer.
`;
              }
              logger.debug(processedFiles);
              let fileInput = null;
              let hasPdfFiles = false;
              let hasImageOrDocxFiles = false;

              if (processedFiles && processedFiles.length > 0) {
                // Check what types of files we have
                const pdfFiles = processedFiles.filter(
                  (file) =>
                    file.mimeType === "application/pdf" ||
                    file.type === "pdf_summary"
                );

                const imageOrDocxFiles = processedFiles.filter(
                  (file) =>
                    file.mimeType?.startsWith("image/") ||
                    file.mimeType ===
                      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
                    file.mimeType === "application/msword" ||
                    file.type === "image_url" ||
                    file.type === "text"
                );

                hasPdfFiles = pdfFiles.length > 0;
                hasImageOrDocxFiles = imageOrDocxFiles.length > 0;

                logger.debug(
                  `File analysis: ${pdfFiles.length} PDF files, ${imageOrDocxFiles.length} image/docx files`
                );

                if (hasPdfFiles && !hasImageOrDocxFiles) {
                  // Only PDF files - use text extraction approach
                  const textInput = pdfFiles
                    .map((file) => file.textContent)
                    .filter(Boolean);
                  fileInput = textInput;
                  logger.debug("Using textInput for PDF files only");
                } else if (hasImageOrDocxFiles && !hasPdfFiles) {
                  // Only image/docx files - use processedFiles approach
                  fileInput = processedFiles;
                  logger.debug("Using processedFiles for image/docx files only");
                } else if (hasPdfFiles && hasImageOrDocxFiles) {
                  // Mixed file types - use hybrid approach
                  // You can choose one of these strategies:

                  // Strategy 1: Use processedFiles (supports both but may not be optimal for PDFs)
                  fileInput = processedFiles;
                  logger.debug("Using processedFiles for mixed file types");

                  // Strategy 2: Separate handling (uncomment if preferred)
                  /*
        const textInput = pdfFiles.map(file => file.textContent).filter(Boolean);
        // Merge text content into enhanced prompt for PDFs
        if (textInput.length > 0) {
          enhancedPrompt += `\n\nAdditional context from PDF files:\n${textInput.join('\n\n')}`;
        }
        // Use processedFiles for images/docx
        fileInput = imageOrDocxFiles;
        logger.debug("Using hybrid approach: PDF text in prompt, images/docx in processedFiles");
        */
                } else {
                  // Fallback - use processedFiles
                  fileInput = processedFiles;
                  logger.debug("Using processedFiles as fallback");
                }
              }
              // logger.debug(textInput);
              logger.debug(
                "File input type:",
                Array.isArray(fileInput) ? "Array" : typeof fileInput
              );
              logger.debug("File input content:", fileInput);
              const response = await openAIService.generateOutput(
                enhancedPrompt,
                AIModel.model,
                AIModel.apiKey,
                AIModel.url,
                historyFor(AIModel.name),
                AIModel.name,
                false, // isWebSearch
                // textInput, // when user upload  pdf........
                // processedFiles,
                fileInput,
                conversationId,
                usage
              );

              const modelRecord = await prisma.aiModel.findFirst({
                where: { name: AIModel.name },
              });

              if (modelRecord) {
                await saveAnswer(async () => {
                await this.chargeUsage(userIdInt, chat.id, modelRecord.id, usage);

                await prisma.message.create({
                  data: {
                    chatId: chat.id,
                    content: response,
                    role: "assistant",
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    metadata: {
                      modelName: AIModel.name,
                      modelId: modelRecord.id,
                      thinkEnabled:
                        thinkingResults && thinkingResults[AIModel.name]
                          ? true
                          : false,
                      thinkingModel:
                        thinkingResults && thinkingResults[AIModel.name]
                          ? AIModel.name
                          : null,
                      thinkingResults:
                        thinkingResults && thinkingResults[AIModel.name]
                          ? { [AIModel.name]: thinkingResults[AIModel.name] }
                          : null,
                    },
                  },
                });
                });
              }

              return {
                name: AIModel.name,
                response,
                modelId: modelRecord?.id,
              };
            } catch (error) {
              logger.error(`Error with ${AIModel.name}:`, error);
              return {
                name: AIModel.name,
                response: await saveAnswer(() =>
                  this.saveFailedResponse(chat.id, AIModel.name, error)
                ),
                error: true,
              };
            }
          });

          responses = await untilStop(Promise.all(promises), []);
        }
      }

      let result;
      let allResponses = [...responses];
      // Failed model calls must not be fed into the merge
      const mergeableResponses = responses.filter(
        (r) => !r.error && typeof r.response === "string"
      );

      // Handle merging - applies to both scenarios
      if (
        (mergeResponse || mergeExistingResponses) &&
        mergeableResponses.length > 1 &&
        !stop.stopped
      ) {
        try {
          const mergeUsage = {};
          const mergedContent = await this.mergeResponses(
            promptContent,
            mergeableResponses,
            mergeUsage
          );
          // mergeResponses() used this same record
          const mergerModelRecord = await this.resolveMergerRecord();

          if (mergerModelRecord) {
            await this.chargeUsage(
              userIdInt,
              chat.id,
              mergerModelRecord.id,
              mergeUsage
            );
          }

          await prisma.message.create({
            data: {
              chatId: chat.id,
              content: mergedContent,
              role: "assistant",
              inputTokens: mergeUsage.inputTokens,
              outputTokens: mergeUsage.outputTokens,
              metadata: {
                merged: true,
                mergeType: mergeExistingResponses ? "existing" : "original",
                models: mergeableResponses.map((r) => r.name).join(", "),
                thinkEnabled: Object.keys(thinkingResults).length > 0,
                thinkingModels:
                  thinkingModelsUsed.length > 0
                    ? thinkingModelsUsed.join(", ")
                    : null,
                thinkingResults: thinkingResults,
              },
            },
          });

          allResponses.push({
            name: "Merged Response",
            response: mergedContent,
          });

          if (mergeResponse) {
            result = {
              status: true,
              message: "Merged Prompt Response",
              data: {
                responses: [
                  {
                    name: "Merged Response",
                    response: mergedContent,
                  },
                ],
                content: promptContent,
                chatId: chat.id,
                conversationId: conversation.id,
                tokensUsed: totalTokensNeeded,
                isEdited: isEditMode,
                webSearchEnabled: webSearchEnabled,
                thinkEnabled: Object.keys(thinkingResults).length > 0,
                thinkingModels: thinkingModelsUsed,
                thinkingResults: thinkingResults,
              },
            };
          } else {
            result = {
              status: true,
              message: "Merged Prompt Response",
              data: {
                responses: allResponses,
                content: promptContent,
                chatId: chat.id,
                conversationId: conversation.id,
                tokensUsed: totalTokensNeeded,
                isEdited: isEditMode,
                webSearchEnabled: webSearchEnabled,
                thinkEnabled: Object.keys(thinkingResults).length > 0,
                thinkingModels: thinkingModelsUsed,
                thinkingResults: thinkingResults,
              },
            };
          }
        } catch (mergeError) {
          // The individual answers are already saved; return them and say
          // the merge failed instead of losing the whole reply.
          logger.error("Error during merge operation:", mergeError);
          result = {
            status: true,
            message: "Prompt Response (merge failed)",
            data: {
              responses: allResponses,
              content: promptContent,
              chatId: chat.id,
              conversationId: conversation.id,
              tokensUsed: totalTokensNeeded,
              isEdited: isEditMode,
              webSearchEnabled: webSearchEnabled,
              thinkEnabled: Object.keys(thinkingResults).length > 0,
              thinkingModels: thinkingModelsUsed,
              thinkingResults: thinkingResults,
              mergeFailed: true,
            },
          };
        }
      } else {
        result = {
          status: true,
          message: webSearchEnabled ? "Web Search Response" : "Prompt Response",
          data: {
            // Merge was asked for but fewer than two models answered
            mergeSkipped: !!(mergeResponse || mergeExistingResponses) && mergeableResponses.length < 2,
            responses: allResponses,
            content: promptContent,
            chatId: chat.id,
            conversationId: conversation.id,
            tokensUsed: totalTokensNeeded,
            isEdited: isEditMode,
            webSearchEnabled: webSearchEnabled,
            thinkEnabled: Object.keys(thinkingResults).length > 0,
            thinkingModels: thinkingModelsUsed,
            thinkingResults: thinkingResults,
          },
        };
      }

      // The user pressed Stop: keep their prompt, drop and refund the answers
      if (stop.stopped && chat && !mergeExistingResponses) {
        await Promise.all(saves);
        await this.keepStoppedPrompt(userIdInt, chat.id, userMessage?.id, lastUsageId);
        await prisma.conversation
          .update({ where: { id: conversation.id }, data: { updatedAt: new Date() } })
          .catch(() => {});
        return res.status(200).json({
          status: true,
          message: "Stopped",
          data: { stopped: true, chatId: chat.id, conversationId: conversation.id },
        });
      }

      await prisma.conversation.update({
        where: {
          id: conversation.id,
        },
        data: {
          updatedAt: new Date(),
        },
      });

      return res.status(200).json(result);
    } catch (error) {
      logger.error("Error in getResponse:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to process request. Please try again.",
        data: null,
      });
    }
  }

  async getAvailableModels(req, res) {
    try {
      const userId = req.user.id;

      // Same rule as the chat endpoint (services/planAccess.js)
      const access = await getPlanAccess(prisma, parseInt(userId));
      if (!access.plan) {
        return res.status(404).json({
          status: false,
          noPlan: true,
          message: "No active subscription found for user",
          data: { models: [] },
        });
      }

      const AIModels = await prisma.aiModel.findMany({
        where: { isAvailable: true, ...access.modelWhere },
        orderBy: { id: "asc" },
      });

      if (!AIModels || AIModels.length === 0) {
        return res.status(404).json({
          status: false,
          message: "No AI models available for your subscription plan",
          data: { models: [] },
        });
      }

      return res.status(200).json({
        status: true,
        message: "Available AI Models",
        data: { models: AIModels.map(toPublicModel) },
      });
    } catch (error) {
      logger.error("Error in getAvailableModels:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to fetch available models: " + error.message,
        data: { models: [] },
      });
    }
  }
  async getUserTokenUsage(req, res) {
    try {
      const { userId } = req.params;

      const user = await prisma.user.findUnique({
        where: { id: parseInt(userId) },
        select: {
          id: true,
          name: true,
          totalTokens: true,
          tokensEarned: true,
        },
      });

      if (!user) {
        return res.status(404).json({
          status: false,
          message: "User not found",
          data: null,
        });
      }

      // Get usage statistics
      const usageRecords = await prisma.modelUsageRecord.findMany({
        where: { userId: parseInt(userId) },
        include: {
          aiModel: {
            select: {
              name: true,
            },
          },
        },
        orderBy: {
          createdAt: "desc",
        },
      });

      // Group usage by model
      const modelUsage = {};
      let totalTokensUsed = 0;

      usageRecords.forEach((record) => {
        const modelName = record.aiModel.name;
        if (!modelUsage[modelName]) {
          modelUsage[modelName] = {
            tokensCharged: 0,
            uses: 0,
          };
        }

        modelUsage[modelName].tokensCharged += record.tokensCharged;
        modelUsage[modelName].uses += 1;
        totalTokensUsed += record.tokensCharged;
      });

      return res.status(200).json({
        status: true,
        message: "User token usage retrieved",
        data: {
          user: {
            id: user.id,
            name: user.name,
            currentTokens: user.totalTokens,
            tokensEarned: user.tokensEarned,
          },
          usage: {
            totalTokensUsed,
            modelUsage,
          },
        },
      });
    } catch (error) {
      logger.error("Error getting user token usage:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve user token usage: " + error.message,
        data: null,
      });
    }
  }
  // Admin: send a tiny prompt to one model to check that its key, URL and
  // model id work. Nothing is charged to any user.
  async testModel(req, res) {
    const id = parseInt(req.params.id);
    const row = Number.isInteger(id) ? await prisma.aiModel.findUnique({ where: { id } }) : null;
    if (!row) {
      return res.status(404).json({ status: false, message: "Model not found" });
    }
    const started = Date.now();
    try {
      const reply = await openAIService.generateOutput(
        "Reply with the single word: OK",
        row.model,
        decryptSecret(row.key),
        row.url,
        [],
        row.name,
        false,
        [],
        null,
        {}
      );
      return res.status(200).json({
        status: true,
        data: {
          ok: true,
          latencyMs: Date.now() - started,
          sample: String(reply || "").replace(/<[^>]*>/g, "").slice(0, 80),
        },
      });
    } catch (error) {
      logger.warn(`Model test failed for ${row.name}: ${error.message}`);
      return res.status(200).json({
        status: true,
        data: {
          ok: false,
          latencyMs: Date.now() - started,
          reason: this.describeProviderError(error),
          detail: String(error.message || "").slice(0, 200),
        },
      });
    }
  }

  async getModels() {
    try {
      logger.debug("Fetching models from PostgreSQL...");
      const modelsList = await prisma.aiModel.findMany({
        where: {
          isAvailable: true,
        },
      });

      if (!modelsList || modelsList.length === 0) {
        logger.debug("No models found in database");
        return [];
      }

      const formattedModels = modelsList.map((model) => {
        return {
          apiKey: decryptSecret(model.key),
          model: model.model,
          url: model.url || "",
          name: model.name,
        };
      });

      logger.debug(`Retrieved ${formattedModels.length} models from database`);
      return formattedModels;
    } catch (error) {
      logger.error("Error fetching models from database: ", error);
      throw new Error("Failed to fetch models from database");
    }
  }

  // CRUD Operations for AI Models
  async createModel(req, res) {
    try {
      const {
        key,
        model,
        name,
        url,
        inputCostPer1MTokens,
        outputCostPer1MTokens,
        marginMultiplier,
        isAvailable,
        guestAllowed,
      } = req.body;

      // Validate required fields
      if (!key || !model || !name) {
        return res.status(400).json({
          status: false,
          message: "API key, model name, and display name are required",
          data: null,
        });
      }

      // Check if model name already exists
      const existingModel = await prisma.aiModel.findUnique({
        where: { name },
      });

      if (existingModel) {
        return res.status(400).json({
          status: false,
          message: "A model with this name already exists",
          data: null,
        });
      }

      // Create the model
      const newModel = await prisma.aiModel.create({
        data: {
          key: encryptSecret(key),
          model,
          name,
          url: url || "",
          isAvailable: isAvailable !== undefined ? isAvailable : true,
          guestAllowed: guestAllowed === true,
          inputCostPer1MTokens:
            inputCostPer1MTokens !== undefined
              ? parseFloat(inputCostPer1MTokens)
              : 0.0,
          outputCostPer1MTokens:
            outputCostPer1MTokens !== undefined
              ? parseFloat(outputCostPer1MTokens)
              : 0.0,
          marginMultiplier:
            marginMultiplier !== undefined ? parseFloat(marginMultiplier) : 2.0,
        },
      });

      return res.status(201).json({
        status: true,
        message: "AI model created successfully",
        data: {
          id: newModel.id,
          name: newModel.name,
          model: newModel.model,
          url: newModel.url,
          isAvailable: newModel.isAvailable,
          inputCostPer1MTokens: newModel.inputCostPer1MTokens,
          outputCostPer1MTokens: newModel.outputCostPer1MTokens,
          marginMultiplier: newModel.marginMultiplier,
        },
      });
    } catch (error) {
      logger.error("Error creating AI model:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to create AI model: " + error.message,
        data: null,
      });
    }
  }

  async getModelById(req, res) {
    try {
      const { id } = req.params;

      const model = await prisma.aiModel.findUnique({
        where: { id: parseInt(id) },
      });

      if (!model) {
        return res.status(404).json({
          status: false,
          message: "AI model not found",
          data: null,
        });
      }

      // Don't return the API key for security
      return res.status(200).json({
        status: true,
        message: "AI model retrieved",
        data: {
          id: model.id,
          name: model.name,
          model: model.model,
          url: model.url,
          isAvailable: model.isAvailable,
          inputCostPer1MTokens: model.inputCostPer1MTokens,
          outputCostPer1MTokens: model.outputCostPer1MTokens,
          marginMultiplier: model.marginMultiplier,
          createdAt: model.createdAt,
          updatedAt: model.updatedAt,
        },
      });
    } catch (error) {
      logger.error("Error retrieving AI model:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve AI model: " + error.message,
        data: null,
      });
    }
  }

  async updateModel(req, res) {
    try {
      const { id } = req.params;
      const {
        key,
        model,
        name,
        url,
        isAvailable,
        guestAllowed,
        inputCostPer1MTokens,
        outputCostPer1MTokens,
        marginMultiplier,
      } = req.body;

      // Find the model first
      const existingModel = await prisma.aiModel.findUnique({
        where: { id: parseInt(id) },
      });

      if (!existingModel) {
        return res.status(404).json({
          status: false,
          message: "AI model not found",
          data: null,
        });
      }

      // Check if name is being changed and already exists on another model
      if (name && name !== existingModel.name) {
        const nameExists = await prisma.aiModel.findFirst({
          where: {
            name,
            id: { not: parseInt(id) },
          },
        });

        if (nameExists) {
          return res.status(400).json({
            status: false,
            message: "A model with this name already exists",
            data: null,
          });
        }
      }

      // Update the model
      const updatedModel = await prisma.aiModel.update({
        where: { id: parseInt(id) },
        data: {
          // Blank or masked keys (as shown to admins) keep the stored key
          key: key && !isMaskedKey(key) ? encryptSecret(key) : existingModel.key,
          model: model !== undefined ? model : existingModel.model,
          name: name !== undefined ? name : existingModel.name,
          url: url !== undefined ? url : existingModel.url,
          isAvailable:
            isAvailable !== undefined ? isAvailable : existingModel.isAvailable,
          guestAllowed:
            guestAllowed !== undefined ? guestAllowed : existingModel.guestAllowed,
          inputCostPer1MTokens:
            inputCostPer1MTokens !== undefined
              ? parseFloat(inputCostPer1MTokens)
              : existingModel.inputCostPer1MTokens,
          outputCostPer1MTokens:
            outputCostPer1MTokens !== undefined
              ? parseFloat(outputCostPer1MTokens)
              : existingModel.outputCostPer1MTokens,
          marginMultiplier:
            marginMultiplier !== undefined
              ? parseFloat(marginMultiplier)
              : existingModel.marginMultiplier,
        },
      });

      return res.status(200).json({
        status: true,
        message: "AI model updated successfully",
        data: {
          id: updatedModel.id,
          name: updatedModel.name,
          model: updatedModel.model,
          url: updatedModel.url,
          isAvailable: updatedModel.isAvailable,
          guestAllowed: updatedModel.guestAllowed,
          inputCostPer1MTokens: updatedModel.inputCostPer1MTokens,
          outputCostPer1MTokens: updatedModel.outputCostPer1MTokens,
          marginMultiplier: updatedModel.marginMultiplier,
          updatedAt: updatedModel.updatedAt,
        },
      });
    } catch (error) {
      logger.error("Error updating AI model:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to update AI model: " + error.message,
        data: null,
      });
    }
  }

  async getAllTheModels(req, res) {
    try {
      const models = await prisma.aiModel.findMany({ orderBy: { id: "asc" } });
      return res.status(200).json({
        status: true,
        message: "Models fetched successfully",
        data: {
          models: models.map(toAdminModel),
        },
      });
    } catch (error) {
      return res.status(500).json({
        status: false,
        message: "Unable to fetch all models",
      });
    }
  }
  async deleteModel(req, res) {
    try {
      const { id } = req.params;

      // Find the model first
      const existingModel = await prisma.aiModel.findUnique({
        where: { id: parseInt(id) },
      });

      if (!existingModel) {
        return res.status(404).json({
          status: false,
          message: "AI model not found",
          data: null,
        });
      }

      // Deleting a model would also delete its usage records (billing
      // history). If it has any, disable it instead so the history stays.
      const usageCount = await prisma.modelUsageRecord.count({
        where: { aiModelId: existingModel.id },
      });
      if (usageCount > 0) {
        await prisma.aiModel.update({
          where: { id: existingModel.id },
          data: { isAvailable: false },
        });
        return res.status(200).json({
          status: true,
          message: "This model has billing history, so it was disabled instead of deleted",
          data: { disabled: true },
        });
      }

      await prisma.aiModel.delete({
        where: { id: parseInt(id) },
      });

      return res.status(200).json({
        status: true,
        message: "AI model deleted successfully",
        data: null,
      });
    } catch (error) {
      logger.error("Error deleting AI model:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to delete AI model: " + error.message,
        data: null,
      });
    }
  }
}

export default new AiController();
