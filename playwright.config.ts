/**
 * Playwright E2E (D10-B2) — `pnpm test:e2e`, against an app that is ALREADY RUNNING (nothing is started here):
 * locally `pnpm build && npx next start -p 3000` + `pnpm worker:dev` + `pnpm mock:dev` + the Compose services, or
 * another environment with E2E_BASE_URL. The full suite runs before each gate (TASKS.md), not in CI on every PR.
 *
 * The tests use the seed's demo accounts and place REAL orders in the database behind the base URL. Variables:
 * tests/e2e/env.ts.
 */
import { defineConfig, devices } from "@playwright/test";
import { e2eEnv } from "./tests/e2e/env";

export default defineConfig({
  testDir: "tests/e2e",
  // The tests share the seed's accounts and carts: one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  outputDir: "test-results/e2e",
  use: {
    baseURL: e2eEnv.baseUrl,
    locale: "sr-Latn-ME",
    timezoneId: "Europe/Podgorica",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Staging is behind Nginx basic auth; the gateway's hosted page (/gateway/pay/…) is on the same origin.
    ...(e2eEnv.basicAuth
      ? {
          httpCredentials: {
            ...e2eEnv.basicAuth,
            origin: new URL(e2eEnv.baseUrl).origin,
          },
        }
      : {}),
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        ...(e2eEnv.browserChannel ? { channel: e2eEnv.browserChannel } : {}),
      },
    },
  ],
});
