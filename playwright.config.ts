import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3311);
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

/**
 * Two projects on purpose:
 *  - `api` drives the warehouse through its HTTP contract and needs no browser,
 *    so it runs anywhere including a bare CI container.
 *  - `ui` walks the operator screens and needs a Chromium download.
 * Run `npx playwright test --project=api` when browsers are unavailable.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "list" : [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { baseURL, trace: "on-first-retry" },
  projects: [
    { name: "api", testMatch: /.*\.api\.spec\.ts/ },
    { name: "ui", testMatch: /.*\.ui\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
  ],
  // Production server, not `next dev`: Next 16 allows only one dev server per
  // directory, and the built output is what actually ships.
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `${baseURL}/api/containers/overview`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { AUTH_DISABLED: "true", DEV_ACTOR_ROLE: "ADMIN" },
  },
});
