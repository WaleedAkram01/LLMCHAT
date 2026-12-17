import { defineConfig, devices } from "@playwright/test";
import { FRONTEND_URL } from "./infra/config.js";

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./global-setup.js",
  // One shared database and dev server: run serially for determinism
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: FRONTEND_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
