import { defineConfig, devices } from "@playwright/test";

// End-to-end tests of the review UI: each test starts its own `mex serve` on a
// fresh copy of fixtures/sample (see e2e/fixtures.ts) and drives it in Chromium.
// `pnpm run test:e2e`; the global setup builds the UI and CLI first.
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 1000 } },
    },
  ],
});
