// Playwright E2E configuration for AI NewsHub
// Run with: npx playwright test --config=e2e/playwright.config.js
export default {
  testDir: ".",
  timeout: 30000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://127.0.0.1:5000",
    headless: true,
    trace: "retain-on-failure"
  }
};
