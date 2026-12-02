/**
 * The E2E tests' configuration (D10-B2) — the only place in the E2E tooling that reads process.env, like
 * src/env.core.ts for the app (CLAUDE.md rule 14). The app's own variables are never read here: these are about
 * WHERE the tests run and AS WHOM.
 *
 *   E2E_BASE_URL          default http://localhost:3000 (Better Auth's local URL: other ports cannot log in)
 *   E2E_PASSWORD          the demo accounts' password; default SEED_DEMO_PASSWORD from .env
 *   E2E_BROWSER_CHANNEL   "msedge" on a machine without Playwright's own Chromium (Windows: Edge is there)
 */

// .env for the local defaults (SEED_DEMO_PASSWORD); variables already set win. Missing file: fine (staging, CI).
try {
  process.loadEnvFile(".env");
} catch {
  // no .env
}

const read = (key: string): string | undefined => {
  const value = process.env[key];
  return value === "" ? undefined : value;
};

export const e2eEnv = {
  baseUrl: read("E2E_BASE_URL") ?? "http://localhost:3000",
  browserChannel: read("E2E_BROWSER_CHANNEL"),
  /** Thrown only when a test needs it, so `playwright test --list` works without one. */
  password(): string {
    const value = read("E2E_PASSWORD") ?? read("SEED_DEMO_PASSWORD");
    if (!value)
      throw new Error(
        "Set E2E_PASSWORD (or SEED_DEMO_PASSWORD in .env): the demo accounts' password",
      );
    return value;
  },
};
