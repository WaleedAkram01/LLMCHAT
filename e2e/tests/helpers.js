import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { API_URL, DATABASE_URL, MOCK_LLM_URL, STATE_DIR, USERS } from "../infra/config.js";

export const api = (p) => `${API_URL}${p.replace(/^\//, "")}`;

const seedState = () =>
  JSON.parse(fs.readFileSync(path.join(STATE_DIR, "seed.json"), "utf8"));

export const seededIds = () => seedState().userIds;
export const proPlanId = () => seedState().proPlanId;

// Logs in through the real API and returns { token, user }
export async function loginApi(request, who) {
  const { email, password } = USERS[who];
  const path_ = who === "admin" ? "admin/login" : "auth/login";
  const res = await request.post(api(path_), { data: { email, password } });
  if (!res.ok()) throw new Error(`login ${who} failed: ${res.status()} ${await res.text()}`);
  const body = await res.json();
  return { token: body.token, user: body.user ?? body.admin ?? body.data };
}

export const bearer = (token) => ({ Authorization: `Bearer ${token}` });

export async function mockRequests() {
  const res = await fetch(`${MOCK_LLM_URL.replace(/\/v1$/, "")}/__requests`);
  return res.json();
}

export async function clearMockRequests() {
  await fetch(`${MOCK_LLM_URL.replace(/\/v1$/, "")}/__requests`, { method: "DELETE" });
}

// Sends a chat turn through the API as the given user
export async function chat(request, token, userId, content, extra = {}) {
  return request.post(api("ai/chat"), {
    headers: bearer(token),
    data: { content, models: ["MockGPT"], userId, ...extra },
  });
}

// Direct SQL access to the isolated test database
export async function sql(text, params = []) {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(text, params)).rows;
  } finally {
    await client.end();
  }
}

export const balanceOf = async (userId) =>
  Number((await sql(`SELECT "totalTokens" FROM "User" WHERE id = $1`, [userId]))[0].totalTokens);

// A new model is in no plan until an admin adds it; tests that chat with one
// put it in the free trial
export const addToTrial = (modelId) =>
  sql(
    `INSERT INTO "SubscriptionAiModel" ("subscriptionId", "aiModelId")
     SELECT id, $1 FROM "Subscription" WHERE "isTrialPlan" ON CONFLICT DO NOTHING`,
    [modelId]
  );
