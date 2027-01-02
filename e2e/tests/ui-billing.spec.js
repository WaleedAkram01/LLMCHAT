// Browser: buy a plan, upgrade it, plan a downgrade, cancel and resume
import { test, expect } from "@playwright/test";
import { credits, makeBuyer, makePlan, spend } from "./billing-helpers.js";

test("buying, upgrading and cancelling from the plans page", async ({ page, request }, testInfo) => {
  // The dev server compiles several pages on the way
  test.setTimeout(300_000);
  await makePlan("UI Basic", { tokens: 1000, monthly: 20, yearly: 200, models: ["MockGPT"] });
  await makePlan("UI Standard", { tokens: 3000, monthly: 40, yearly: 400, models: ["MockGPT", "MockClaude"] });
  const u = await makeBuyer(request, "ui-buyer", 50);

  await page.goto("/");
  await page.getByPlaceholder("your@email.com").fill("ui-buyer@e2e.test");
  await page.getByPlaceholder("••••••••").fill("BillPass123!");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/chat/);

  const card = (name) =>
    page.getByRole("heading", { name, exact: true, level: 3 }).locator("..");
  await page.goto("/subscriptions");
  await expect(card("UI Basic")).toContainText("1 AI model");
  await card("UI Basic").getByRole("button", { name: "Subscribe" }).click();
  await expect(page.getByText("UI Basic is active with 1,000 credits.").first()).toBeVisible();
  await expect(page).toHaveURL(/\/chat/);

  await spend(u.id, 400);
  await page.goto("/subscriptions");
  await expect(card("UI Basic").getByRole("button", { name: "Current plan" })).toBeDisabled();
  await expect(page.getByText(/Renews on/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("plans.png"), fullPage: true });

  await card("UI Standard").getByRole("button", { name: "Upgrade" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("$28");
  await page.screenshot({ path: testInfo.outputPath("upgrade.png") });
  await dialog.getByRole("button", { name: "Pay $28" }).click();
  await expect(page.getByText("You are now on UI Standard.")).toBeVisible();
  await expect(card("UI Standard").getByRole("button", { name: "Current plan" })).toBeDisabled();
  expect(await credits(u.id)).toEqual({ total: 3050, plan: 3000 });

  await card("UI Basic").getByRole("button", { name: "Switch at renewal" }).click();
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/Changes to UI Basic on/)).toBeVisible();
  await card("UI Standard").getByRole("button", { name: "Keep this plan" }).click();
  await dialog.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/Renews on/)).toBeVisible();

  await page.getByRole("button", { name: "Cancel plan" }).click();
  await dialog.getByRole("button", { name: "Cancel plan" }).click();
  await expect(page.getByText(/Cancelled. You can use it until/)).toBeVisible();
  await page.getByRole("button", { name: "Resume plan" }).click();
  await expect(page.getByText(/Renews on/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("plans-mobile.png"), fullPage: true });
});
