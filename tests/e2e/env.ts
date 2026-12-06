/**
 * The E2E tests' configuration (D10-B2) — the only place in the E2E tooling that reads process.env, like
 * src/env.core.ts for the app (CLAUDE.md rule 14). The app's own variables are never read here: these are about
 * WHERE the tests run and AS WHOM.
 *
 *   E2E_BASE_URL          default http://localhost:3000 (Better Auth's local URL: other ports cannot log in)
 *   E2E_PASSWORD          the demo accounts' password; default SEED_DEMO_PASSWORD from .env
 *   E2E_BROWSER_CHANNEL   "msedge" on a machine without Playwright's own Chromium (Windows: Edge is there)
 *   E2E_BASIC_AUTH_USER   staging's Nginx basic-auth login (README → CI/CD: the full suite runs against staging
 *   E2E_BASIC_AUTH_PASS   before each gate); both or neither — unset locally and on production (no basic auth)
 * Failure scenes (D15-B1, failure-scenes.spec.ts) — each one is SKIPPED unless its variables are set:
 *   E2E_GATEWAY_ADMIN_URL   the mock gateway's admin, e.g. http://127.0.0.1:4010/gateway/admin (local) or
 *   E2E_GATEWAY_ADMIN_USER  http://127.0.0.1:3112/gateway/admin (laptop fallback) — never public on the server;
 *   E2E_GATEWAY_ADMIN_PASS  all three or none: "replay last callback" replays the gateway's LAST callback, whoever's
 *   E2E_SUPPLIER_DOWN       "demo-supplier-c" when mock-services runs with MOCK_SUPPLIER_BEHAVIOUR making Hotel
 *                           Tekstil "down" (no other value is supported)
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

const adminUrl = read("E2E_GATEWAY_ADMIN_URL");
const adminUser = read("E2E_GATEWAY_ADMIN_USER");
const adminPass = read("E2E_GATEWAY_ADMIN_PASS");
const adminSet = [adminUrl, adminUser, adminPass].filter(Boolean).length;
if (adminSet !== 0 && adminSet !== 3) {
  throw new Error(
    "Set all of E2E_GATEWAY_ADMIN_URL, E2E_GATEWAY_ADMIN_USER and E2E_GATEWAY_ADMIN_PASS, or none",
  );
}

const basicAuthUser = read("E2E_BASIC_AUTH_USER");
const basicAuthPass = read("E2E_BASIC_AUTH_PASS");
if ((basicAuthUser === undefined) !== (basicAuthPass === undefined)) {
  throw new Error(
    "Set both E2E_BASIC_AUTH_USER and E2E_BASIC_AUTH_PASS, or neither",
  );
}

export const e2eEnv = {
  baseUrl: read("E2E_BASE_URL") ?? "http://localhost:3000",
  browserChannel: read("E2E_BROWSER_CHANNEL"),
  /** Sent only to the base URL's origin (Playwright's `httpCredentials.origin`), never to another host. */
  basicAuth:
    basicAuthUser && basicAuthPass
      ? { username: basicAuthUser, password: basicAuthPass }
      : undefined,
  /** The mock gateway's admin page (failure scenes: replayed callback); undefined = that scene is skipped. */
  gatewayAdmin:
    adminUrl && adminUser && adminPass
      ? { url: adminUrl, username: adminUser, password: adminPass }
      : undefined,
  /** The supplier whose stock API mock-services answers with 503 (failure scenes: supplier down). */
  supplierDown: read("E2E_SUPPLIER_DOWN"),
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
