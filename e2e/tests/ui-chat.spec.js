// Browser E2E: the real Next.js app talking to the real backend + database,
// with a mock LLM provider.
import { test, expect } from "@playwright/test";
import { USERS } from "../infra/config.js";

async function loginUI(page, who = "alice") {
  const { email, password } = USERS[who];
  await page.goto("/");
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder("••••••••").fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/chat/);
}

async function selectModels(page, names) {
  await page.getByRole("button", { name: /Select AI Models|models? selected/ }).click();
  for (const name of names) {
    await page.getByLabel(name, { exact: true }).check();
  }
  await page.getByRole("button", { name: "Apply" }).click();
}

const composer = (page) => page.locator("textarea");

async function send(page, text) {
  await composer(page).fill(text);
  await page.getByRole("button", { name: /^Submit$/ }).click();
}

test("unauthenticated visitors are sent to login", async ({ page }) => {
  await page.goto("/chat");
  await expect(page).toHaveURL(/localhost:\d+\/?$/);
});

test("wrong password shows an error and stays on login", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("your@email.com").fill(USERS.alice.email);
  await page.getByPlaceholder("••••••••").fill("wrong-password");
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByText(/incorrect password/i).first()).toBeVisible();
  await expect(page).not.toHaveURL(/\/chat/);
});

test("login, pick two models, and get both answers", async ({ page }) => {
  await loginUI(page);
  await selectModels(page, ["MockGPT", "MockClaude"]);
  await expect(page.getByRole("button", { name: "2 models selected" })).toBeVisible();
  // Regression: the chat page used to mount a second <Toaster />
  await expect(page.getByRole("status").filter({ hasText: "2 models selected" })).toHaveCount(1);

  await send(page, "What is the capital of Pakistan?");

  await expect(page.getByText("[mock-gpt] What is the capital of Pakistan?")).toBeVisible();
  await expect(page.getByText("[mock-claude] What is the capital of Pakistan?")).toBeVisible();
});

test("upload a text file and the model receives its contents", async ({ page }) => {
  await loginUI(page);
  await selectModels(page, ["MockGPT"]);

  await page.locator('input[type="file"]').setInputFiles({
    name: "facts.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("The Badshahi Mosque is in Lahore."),
  });
  await expect(page.getByText(/uploaded successfully/i).first()).toBeVisible();

  await send(page, "Summarise the file");
  await expect(page.getByText(/\[mock-gpt\] Summarise the file.*Badshahi Mosque/)).toBeVisible();
});

test("conversation survives a reload and appears in the sidebar", async ({ page }) => {
  await loginUI(page);
  await selectModels(page, ["MockGPT"]);
  await send(page, "Remember this reload-marker please");
  await expect(page.getByText("[mock-gpt] Remember this reload-marker please")).toBeVisible();

  await page.reload();
  await expect(page.getByText(/Remember this reload-marker/).first()).toBeVisible();
});

test("share link can be opened without logging in", async ({ page, context, browser }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await loginUI(page);
  await selectModels(page, ["MockGPT"]);
  await send(page, "share-marker question");
  await expect(page.getByText("[mock-gpt] share-marker question")).toBeVisible();

  const shareResponse = page.waitForResponse((r) => r.url().includes("/chats/share/generate/"));
  await page.getByRole("button", { name: "Share Chat" }).first().click();
  const shareBody = await (await shareResponse).json();
  expect(shareBody.success).toBeTruthy();
  const sharePath = new URL(shareBody.shareUrl).pathname;

  const anon = await browser.newContext();
  const anonPage = await anon.newPage();
  await anonPage.goto(sharePath);
  await expect(anonPage.getByText(/\[mock-gpt\] share-marker question/)).toBeVisible();
  await anon.close();
});

test("logout returns to login and protects /chat again", async ({ page }) => {
  await loginUI(page);
  await page.getByRole("button", { name: /menu/i }).or(page.locator("header button").last()).first().click();
  await page.getByRole("button", { name: /logout|log out|sign out/i }).click();
  await expect(page).toHaveURL(/localhost:\d+\/?$/);

  await page.goto("/chat");
  await expect(page).toHaveURL(/localhost:\d+\/?$/);
});
