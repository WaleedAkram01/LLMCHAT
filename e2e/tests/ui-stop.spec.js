// The Stop button in the browser: the prompt stays, no answer appears, and the
// message box is free again straight away.
import { test, expect } from "@playwright/test";
import { USERS } from "../infra/config.js";

test("Stop keeps the prompt without an answer, and the next message works", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("your@email.com").fill(USERS.alice.email);
  await page.getByPlaceholder("••••••••").fill(USERS.alice.password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/chat/);
  await page.getByRole("button", { name: /Select AI Models|models? selected/ }).click();
  await page.getByLabel("MockGPT", { exact: true }).check();
  await page.getByRole("button", { name: "Apply" }).click();

  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("SLOWREPLY ui stop marker");
  await page.getByRole("button", { name: /^Submit$/ }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  // Free at once, and the prompt is shown once, marked as stopped
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(page.getByText(/^Stopped/).first()).toBeVisible();
  await page.waitForTimeout(4000); // longer than the slow model needs
  await expect(page.getByText("[mock-gpt] SLOWREPLY ui stop marker")).toHaveCount(0);

  await box.fill("question after stop");
  await page.getByRole("button", { name: /^Submit$/ }).click();
  await expect(page.getByText("[mock-gpt] question after stop")).toBeVisible();

  await page.reload();
  await expect(page.getByText("[mock-gpt] question after stop")).toBeVisible();
  await expect(page.getByText("[mock-gpt] SLOWREPLY ui stop marker")).toHaveCount(0);
});
