import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, "../..");
export const BACKEND_DIR = path.join(ROOT, "chat-ai-backend");
export const FRONTEND_DIR = path.join(ROOT, "chat-ai-frontend-main");
export const STATE_DIR = path.resolve(here, "../.state");

export const PORTS = {
  postgres: 54329,
  mockLLM: 4010,
  mockStripe: 4011,
  backend: 5055,
  frontend: 3055,
};

export const DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${PORTS.postgres}/chat_e2e`;
export const API_URL = `http://localhost:${PORTS.backend}/api/v1/`;
export const FRONTEND_URL = `http://localhost:${PORTS.frontend}`;
export const MOCK_LLM_URL = `http://127.0.0.1:${PORTS.mockLLM}/v1`;
export const MOCK_STRIPE_URL = `http://127.0.0.1:${PORTS.mockStripe}`;
export const JWT_SECRET = "e2e-jwt-secret";

export const USERS = {
  alice: { name: "Alice Test", email: "alice@e2e.test", password: "Password123!" },
  bob: { name: "Bob Test", email: "bob@e2e.test", password: "Password123!" },
  carol: { name: "Carol Billing", email: "carol@e2e.test", password: "Password123!" },
  dave: { name: "Dave Buyer", email: "dave@e2e.test", password: "Password123!" },
  admin: { name: "Admin Test", email: "admin@e2e.test", password: "AdminPass123!" },
};

export const MODELS = [
  { name: "MockGPT", model: "mock-gpt", key: "sk-mock-secret-gpt-1234" },
  { name: "MockClaude", model: "mock-claude", key: "sk-mock-secret-claude-5678" },
  { name: "MockBroken", model: "mock-broken", key: "sk-mock-secret-broken-9012" },
  { name: "MockGemini", model: "mock-gemini", key: "sk-mock-secret-gemini-3456" },
];

// Every real secret from the developer's .env is overridden so tests can
// never reach paid APIs, Stripe, or send real email. dotenv does not
// override variables that are already set.
export const BACKEND_ENV = {
  DATABASE_URL,
  JWT_SECRET,
  PORT: String(PORTS.backend),
  CORS_ORIGINS: FRONTEND_URL,
  FRONTEND_URL,
  NODE_ENV: "test",
  MERGER_MODEL_NAME: "MockGPT",
  GUEST_BURST_LIMIT: "1000",
  // The whole suite logs in many times from one IP
  AUTH_RATE_LIMIT: "1000",
  API_RATE_LIMIT: "5000",
  OPENAI_API_KEY: "test-key",
  GROK_API_KEY: "test-key",
  MISTRAL_API_KEY: "test-key",
  CLAUDE_API_KEY: "test-key",
  GROQ_API_KEY: "test-key",
  DEEPSEEK_API_KEY: "test-key",
  GEMINI_API_KEY: "test-key",
  PERPLEXITY_API_KEY: "test-key",
  STRIPE_SECRET_KEY: "sk_test_e2e_dummy",
  STRIPE_API_BASE: MOCK_STRIPE_URL,
  STRIPE_WEBHOOK_SECRET: "whsec_e2e_test_secret",
  KEY_ENCRYPTION_SECRET: "e2e-key-encryption-secret",
  EMAIL_HOST: "127.0.0.1",
  EMAIL_PORT: "9",
  EMAIL_SECURE: "false",
  EMAIL_USER: "e2e",
  EMAIL_PASSWORD: "e2e",
  EMAIL_FROM: "e2e@e2e.test",
  // Sign-ups must enter the email code; emails go to the log, not out
  EMAIL_TRANSPORT: "log",
  REQUIRE_EMAIL_VERIFICATION: "true",
};
