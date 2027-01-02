// Limits that keep the cost of every AI call predictable, and the helpers the
// balance check uses to estimate a request's cost before any model is called.
//
// - Each model sees only the user's prompts and its OWN earlier answers (or
//   the merged answer), not every other model's answers or the think notes.
// - That history is cut to the newest MAX_HISTORY_TOKENS.
// - Every answer is limited to MAX_OUTPUT_TOKENS.
// - Web search adds a fixed fee per search, on top of the tokens.

const intEnv = (name, fallback) => {
  const value = parseInt(process.env[name], 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

// Room for a full answer (about 3,000 words; gpt-oss and Qwen3 count their
// thinking as output too), while keeping one call's cost bounded.
// Groq's per-minute limit (8,000 tokens on our plan) counts the history AND
// this limit, so history + answer limit must stay under 8,000 or Groq
// refuses the request as "too large".
export const MAX_OUTPUT_TOKENS = intEnv("MAX_OUTPUT_TOKENS", 4096);
// Earlier messages sent with a new prompt (about 2,000 words)
export const MAX_HISTORY_TOKENS = intEnv("MAX_HISTORY_TOKENS", 3000);
// Guests send their history from the browser; they get less of it
export const GUEST_HISTORY_TOKENS = intEnv("GUEST_HISTORY_TOKENS", 3000);
// System message and message framing added to every call
export const PROMPT_OVERHEAD_TOKENS = 100;
// Think notes added to each answer's prompt (asked for: under 250 words)
export const THINK_NOTE_TOKENS = 1000;
// A picture costs roughly this much whatever its file size (OpenAI: about
// 1,100 tokens for a large "high detail" image)
export const IMAGE_TOKENS = 1500;

// About 4 characters per token
export const estimateTokens = (value) => {
  if (value == null) return 0;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Math.ceil(text.length / 4);
};

const messageTokens = (message) => estimateTokens(message.content) + 4;

// Tokens the uploaded files add to the prompt
export const fileTokens = (files = []) =>
  files.reduce((sum, file) => {
    if (file.type === "image_url") return sum + IMAGE_TOKENS;
    return sum + (file.estimatedTokens ?? estimateTokens(file.textContent || ""));
  }, 0);

// Web search fee per search in US dollars, by provider. Published prices:
// Perplexity $5 per 1,000 searches, OpenAI and xAI about $25 per 1,000.
// Groq's browser search has no published price, so it is charged like
// Perplexity's. WEB_SEARCH_FEE_USD overrides all of them.
export const webSearchFeeUsd = (url) => {
  const override = parseFloat(process.env.WEB_SEARCH_FEE_USD);
  if (Number.isFinite(override) && override >= 0) return override;
  const u = String(url || "");
  if (!u || u.includes("openai.com") || u.includes("x.ai")) return 0.025;
  return 0.005;
};

// Splits a flat history into exchanges (one prompt and its answers). Rows
// from the database carry their chatId; a guest's browser history does not,
// so a new exchange starts at each user message.
const toExchanges = (history) => {
  const exchanges = [];
  let current = null;
  for (const message of history) {
    const startsNew =
      !current ||
      (message.chatId != null
        ? message.chatId !== current.chatId
        : message.role === "user" && current.messages.some((m) => m.role !== "user"));
    if (startsNew) {
      current = { chatId: message.chatId, messages: [] };
      exchanges.push(current);
    }
    current.messages.push(message);
  }
  return exchanges;
};

// One exchange as a model should see it: the prompt, then that model's own
// answer, or the merged answer, or else the first answer.
const exchangeFor = (exchange, modelName) => {
  const prompts = exchange.messages.filter((m) => m.role === "user");
  const answers = exchange.messages.filter(
    (m) => m.role === "assistant" && !m.metadata?.error
  );
  const answer =
    answers.find((m) => modelName && m.metadata?.modelName === modelName) ??
    answers.find((m) => m.metadata?.merged) ??
    answers[0];
  return answer ? [...prompts, answer] : prompts;
};

const shorten = (message, maxTokens) => {
  const text = typeof message.content === "string" ? message.content : "";
  const maxChars = Math.max(maxTokens * 4, 200);
  if (text.length <= maxChars) return message;
  return { ...message, content: `${text.slice(0, maxChars)} …` };
};

// Keeps the newest exchanges that fit in the budget, oldest first. If even
// the newest one is too long, it is kept but shortened, so a follow-up
// question still has its context.
const fitToBudget = (exchanges, budget) => {
  const kept = [];
  let used = 0;
  for (let i = exchanges.length - 1; i >= 0; i--) {
    const messages = exchanges[i];
    const size = messages.reduce((sum, m) => sum + messageTokens(m), 0);
    if (used + size > budget) {
      if (kept.length === 0 && messages.length > 0) {
        const share = Math.floor(budget / messages.length);
        kept.unshift(messages.map((m) => shorten(m, share)));
      }
      break;
    }
    kept.unshift(messages);
    used += size;
  }
  return kept.flat();
};

// The history one model receives with a new prompt
export const historyForModel = (history, modelName, budget = MAX_HISTORY_TOKENS) => {
  const usable = (history || []).filter(
    (m) => (m.role === "user" || m.role === "assistant") && !m.metadata?.error
  );
  return fitToBudget(
    toExchanges(usable).map((exchange) => exchangeFor(exchange, modelName)),
    budget
  );
};

export const historyTokens = (history) =>
  (history || []).reduce((sum, m) => sum + messageTokens(m), 0);
