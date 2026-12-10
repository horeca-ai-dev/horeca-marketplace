/**
 * The single place that reads process.env (CLAUDE.md rule 14, enforced by ESLint).
 *
 * Two files, one module:
 *   src/env.core.ts  (this file) — schemas, getters, assertEnv(). No `server-only`, so plain Node can
 *                    load it: the worker and migrate bundles, drizzle-kit, Vitest, and every module
 *                    those reach (db client, pg-boss, e-mail, auth — tests import auth too).
 *   src/env.ts       — `import "server-only"` + re-export. For Next.js-only code (src/app, src/components,
 *                    instrumentation.ts); ESLint stops those folders from importing this file directly,
 *                    so a Client Component that touches configuration fails the build.
 *
 * History: D2-B1 started the getters (database keys), D2-B2 added Better Auth, D2-B4 e-mail; D2-A4 added
 * Zod validation, the remaining keys, assertEnv() and the build-time switch.
 *
 * Two ways a key is checked:
 *   1. When it is READ (the getters below): importing this file never throws — `next build`, drizzle-kit
 *      and the tests run without most variables.
 *   2. At startup, all at once: assertEnv("web" | "worker" | "migrate" | …) checks every key that entry point
 *      needs and lists every problem in one error, so a container with a missing or malformed variable
 *      refuses to boot (README → "Environment variables"). Error messages name keys, never values.
 *
 * Build-time switch: SKIP_ENV_VALIDATION=1 makes assertEnv() a no-op (the Docker build stage sets it);
 * `next build` is also detected through NEXT_PHASE, so CI and local builds need nothing.
 */
import { z } from "zod";

// ── Schemas ──────────────────────────────────────────────────────────────────────────────────────

const url = z.url();
const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });
const smtpUrl = z.url({ protocol: /^smtps?$/ });
const httpUrl = z.url({ protocol: /^https?$/ });
const nonEmpty = z.string().min(1);
const secret32 = z.string().min(32, "must be at least 32 characters");
/** "true" / "false" only (a typo like "ture" is an error, not silently false). */
const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const schema = {
  APP_ENV: z.enum(["local", "staging", "production"]),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace"])
    .default("info"),
  APP_URL: url,

  DATABASE_URL: postgresUrl,
  DATABASE_WORKER_URL: postgresUrl,
  DATABASE_MIGRATE_URL: postgresUrl,
  MIGRATIONS_DIR: nonEmpty.default("src/server/db/migrations"),

  BETTER_AUTH_URL: url,
  BETTER_AUTH_SECRET: secret32,
  REGISTRATION_OPEN: flag,
  /** Password of the seeded demo accounts. Optional: only production insists on it (see the seed). */
  SEED_DEMO_PASSWORD: z
    .string()
    .min(8, "must be at least 8 characters")
    .optional(),
  /**
   * Directory of the scraper's output (D13-A3), e.g. `.seed-private/scraped`. Optional: unset = only the generated demo
   * products. Set = the seed also adds the scraped ones, and fails if the directory cannot be read.
   */
  SEED_SCRAPED_DIR: z.string().min(1).optional(),
  /**
   * Directory of product images by SKU (issue 313), e.g. `.seed-private/images` with `GO-1001.jpg`. Optional: a seed
   * product with a file here gets that image instead of the dummy. Set = the seed fails if it cannot be read.
   */
  SEED_IMAGES_DIR: z.string().min(1).optional(),

  MEILI_HOST: url,
  MEILI_API_KEY: z.string().min(16, "must be at least 16 characters"),

  /** Media storage: S3-compatible object storage, Garage in every environment (decision 013). */
  S3_ENDPOINT: httpUrl,
  S3_REGION: nonEmpty,
  /** S3 bucket naming rules: 3-63 characters, lower-case letters, digits, dots and hyphens. */
  S3_BUCKET: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
      "is not a valid S3 bucket name",
    ),
  S3_ACCESS_KEY_ID: nonEmpty,
  S3_SECRET_ACCESS_KEY: nonEmpty,
  /** Garage needs path-style requests (no bucket sub-domains); "false" only for a provider that wants virtual-host style. */
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  EMAIL_FROM: nonEmpty,
  SMTP_URL: smtpUrl,

  PAYMENT_GATEWAY_URL: url,
  PAYMENT_GATEWAY_API_KEY: nonEmpty,
  PAYMENT_WEBHOOK_SECRET: secret32,
  /**
   * Where the gateway POSTs its signed events (D11-B2). Optional: unset = APP_URL + /api/payments/callback. On the
   * servers it is the web container's address on the Compose network (http://web:3000/api/payments/callback),
   * because the public staging URL is behind basic auth and mock-services would get 401 there.
   */
  PAYMENT_CALLBACK_URL: httpUrl.optional(),
  SUPPLIER_API_URL: url,
  SUPPLIER_API_KEY: nonEmpty,

  /** mock-services only (D6-A3). The port is 4010 in every environment. */
  MOCK_SERVICES_PORT: z.coerce.number().int().min(1).max(65535).default(4010),
  /** 127.0.0.1 on a developer's machine; the container sets 0.0.0.0 (reachable on the Compose network only). */
  MOCK_SERVICES_HOST: nonEmpty.default("127.0.0.1"),
  /** JSON: behaviour per supplier external code — parsed and checked in src/mock-services/config.ts. */
  MOCK_SUPPLIER_BEHAVIOUR: nonEmpty.default("{}"),
  /** Quantity the mock answers for a SKU that is not in its seed data. */
  MOCK_DEFAULT_STOCK: z.coerce
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .default(100),
  /**
   * mock-services: the gateway's base URL as the BUYER'S BROWSER reaches it (the hosted card page). On the server
   * the gateway is under /gateway/ on our own domain, so it is APP_URL there.
   */
  MOCK_GATEWAY_PUBLIC_URL: httpUrl.default("http://127.0.0.1:4010"),
  /** Basic auth of the gateway's admin page. Both unset = the admin is closed (404); set one, set both. */
  MOCK_GATEWAY_ADMIN_USER: nonEmpty.optional(),
  MOCK_GATEWAY_ADMIN_PASSWORD: z
    .string()
    .min(12, "must be at least 12 characters")
    .optional(),

  AI_ENABLED: flag,
  /** Claude (stretch S3/S4). With AI_ENABLED=true: this key + ANTHROPIC_MODEL, or the Groq pair below (ADR 018). */
  ANTHROPIC_API_KEY: nonEmpty.optional(),
  ANTHROPIC_MODEL: nonEmpty,
  /** Groq, the fallback provider: used only when ANTHROPIC_API_KEY is not set (ADR 018). */
  GROQ_API_KEY: nonEmpty.optional(),
  GROQ_MODEL: nonEmpty.optional(),
  /** AI suggestions one supplier may ask for in the last 60 minutes (stretch S3; counted in `ai_requests`). */
  AI_HOURLY_LIMIT_PER_SUPPLIER: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(30),
  /** AI search interpretations one organization may ask for in the last 60 minutes (stretch S4; counted in `ai_requests`). */
  AI_SEARCH_HOURLY_LIMIT: z.coerce.number().int().min(1).max(1000).default(60),
  /** What the whole platform may spend on the AI API per calendar day (Podgorica), in US cents (the API bills USD). */
  AI_DAILY_COST_CAP_USD_CENTS: z.coerce
    .number()
    .int()
    .min(0)
    .max(100_000)
    .default(200),
} satisfies Record<string, z.ZodType>;

type Key = keyof typeof schema;
type Value<K extends Key> = z.output<(typeof schema)[K]>;

/** What each entry point needs at startup. Keys with a default are listed only where they matter. */
const ROLE_KEYS = {
  web: [
    "APP_ENV",
    "LOG_LEVEL",
    "APP_URL",
    "DATABASE_URL",
    "BETTER_AUTH_URL",
    "BETTER_AUTH_SECRET",
    "REGISTRATION_OPEN",
    "MEILI_HOST",
    "MEILI_API_KEY",
    "S3_ENDPOINT",
    "S3_REGION",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "S3_FORCE_PATH_STYLE",
    "PAYMENT_GATEWAY_URL",
    "PAYMENT_GATEWAY_API_KEY",
    "PAYMENT_WEBHOOK_SECRET",
    "PAYMENT_CALLBACK_URL",
    "SUPPLIER_API_URL",
    "SUPPLIER_API_KEY",
    "AI_ENABLED",
    "AI_HOURLY_LIMIT_PER_SUPPLIER",
    "AI_SEARCH_HOURLY_LIMIT",
    "AI_DAILY_COST_CAP_USD_CENTS",
  ],
  worker: [
    "APP_ENV",
    "LOG_LEVEL",
    "APP_URL",
    "DATABASE_URL",
    "DATABASE_WORKER_URL",
    "MEILI_HOST",
    "MEILI_API_KEY",
    "S3_ENDPOINT",
    "S3_REGION",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "S3_FORCE_PATH_STYLE",
    "EMAIL_FROM",
    "SMTP_URL",
    "PAYMENT_GATEWAY_URL",
    "PAYMENT_GATEWAY_API_KEY",
    "SUPPLIER_API_URL",
    "SUPPLIER_API_KEY",
    "AI_ENABLED",
    "AI_HOURLY_LIMIT_PER_SUPPLIER",
    "AI_SEARCH_HOURLY_LIMIT",
    "AI_DAILY_COST_CAP_USD_CENTS",
  ],
  migrate: ["DATABASE_MIGRATE_URL", "MIGRATIONS_DIR"],
  // Reference rows as the owner; demo users through Better Auth, which needs the app login and its secrets; the
  // dummy images through the storage module.
  seed: [
    "APP_ENV",
    "APP_URL",
    "DATABASE_URL",
    "DATABASE_MIGRATE_URL",
    "BETTER_AUTH_URL",
    "BETTER_AUTH_SECRET",
    // The demo products' dummy images go into the bucket (D10-A4).
    "S3_ENDPOINT",
    "S3_REGION",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "S3_FORCE_PATH_STYLE",
  ],
  // Rebuilds the search index from Postgres, as the worker login (src/search-reindex.ts).
  "search-reindex": [
    "APP_ENV",
    "LOG_LEVEL",
    "DATABASE_WORKER_URL",
    "MEILI_HOST",
    "MEILI_API_KEY",
  ],
  // An external system: no database, no storage, no auth — only its own port, keys and behaviour. The gateway's
  // key and webhook secret are the SAME values web and worker use (both sides of the HTTP contract).
  "mock-services": [
    "LOG_LEVEL",
    "SUPPLIER_API_KEY",
    "MOCK_SERVICES_PORT",
    "MOCK_SERVICES_HOST",
    "MOCK_SUPPLIER_BEHAVIOUR",
    "MOCK_DEFAULT_STOCK",
    "PAYMENT_GATEWAY_API_KEY",
    "PAYMENT_WEBHOOK_SECRET",
    "MOCK_GATEWAY_PUBLIC_URL",
    "MOCK_GATEWAY_ADMIN_USER",
    "MOCK_GATEWAY_ADMIN_PASSWORD",
  ],
} as const satisfies Record<string, readonly Key[]>;

export type EnvRole = keyof typeof ROLE_KEYS;

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

/** An empty string counts as "not set" (KEY= in an env file), so defaults and "required" behave. */
function raw(key: string): string | undefined {
  const value = process.env[key];
  return value === "" ? undefined : value;
}

function parse<K extends Key>(
  key: K,
): { ok: true; value: Value<K> } | { ok: false; problem: string } {
  const value = raw(key);
  const result = schema[key].safeParse(value);
  if (result.success) return { ok: true, value: result.data as Value<K> };
  // Only Zod's message, never the value: it may be a secret.
  const problem =
    value === undefined
      ? "is not set"
      : (result.error.issues[0]?.message ?? "is invalid");
  return { ok: false, problem };
}

function read<K extends Key>(key: K): Value<K> {
  const result = parse(key);
  if (!result.ok)
    throw new Error(
      `Environment variable ${key} ${result.problem} (see .env.example)`,
    );
  return result.value;
}

/**
 * True only in the `next dev` server. Not configuration (Next.js sets NODE_ENV itself, and it is no key of
 * the schema above): the one use is the Content-Security-Policy, which must allow eval and the hot-reload
 * socket there and nowhere else (src/proxy.ts).
 */
export function isDevServer(): boolean {
  return process.env.NODE_ENV === "development";
}

/**
 * Checks every key the entry point needs and throws ONE error listing all problems.
 * Called first thing by src/instrumentation.ts (web), src/worker.ts, src/migrate.ts and src/seed.ts.
 */
export function assertEnv(role: EnvRole): void {
  if (raw("SKIP_ENV_VALIDATION") === "1") return;
  if (raw("NEXT_PHASE") === "phase-production-build") return;

  const keys: Key[] = [...ROLE_KEYS[role]];
  const problems: string[] = [];
  // An AI provider is needed only when the AI features are switched on (stretch S3/S4): Claude when its key is set,
  // otherwise Groq (ADR 018).
  if (
    role !== "migrate" &&
    role !== "mock-services" &&
    raw("AI_ENABLED") === "true"
  ) {
    if (raw("ANTHROPIC_API_KEY")) keys.push("ANTHROPIC_MODEL");
    else if (raw("GROQ_API_KEY")) {
      if (!raw("GROQ_MODEL")) problems.push("  - GROQ_MODEL is not set");
    } else {
      problems.push(
        "  - ANTHROPIC_API_KEY or GROQ_API_KEY must be set when AI_ENABLED=true",
      );
    }
  }

  for (const key of keys) {
    const result = parse(key);
    if (!result.ok) problems.push(`  - ${key} ${result.problem}`);
  }
  if (problems.length > 0)
    throw new Error(
      `Invalid environment for "${role}" (see .env.example):\n${problems.join("\n")}`,
    );
}

// ── Getters (the API every caller uses: env.KEY) ─────────────────────────────────────────────────

export const env = {
  /** local | staging | production. */
  get APP_ENV() {
    return read("APP_ENV");
  },
  /** pino level (D3-B3). */
  get LOG_LEVEL() {
    return read("LOG_LEVEL");
  },
  /** Public URL of this deployment (e.g. https://staging.horeca.bogdandelic.online). */
  get APP_URL() {
    return read("APP_URL");
  },

  /** horeca_app — web, and worker jobs acting for a user. */
  get DATABASE_URL() {
    return read("DATABASE_URL");
  },
  /** horeca_worker — only the worker container has it. */
  get DATABASE_WORKER_URL() {
    return read("DATABASE_WORKER_URL");
  },
  /** horeca_owner — only the migrate entry (and drizzle-kit) use it. */
  get DATABASE_MIGRATE_URL() {
    return read("DATABASE_MIGRATE_URL");
  },
  /** Where the migrate entry finds the SQL files; the image sets /app/migrations. */
  get MIGRATIONS_DIR() {
    return read("MIGRATIONS_DIR");
  },

  /** Base URL Better Auth uses for its own links and cookies (normally = APP_URL). */
  get BETTER_AUTH_URL() {
    return read("BETTER_AUTH_URL");
  },
  /** Signs session cookies. At least 32 random characters; different per environment. */
  get BETTER_AUTH_SECRET() {
    return read("BETTER_AUTH_SECRET");
  },
  /** "true" = anyone may register. Seed users are created server-side regardless. */
  get REGISTRATION_OPEN() {
    return read("REGISTRATION_OPEN");
  },
  /** Password of the demo accounts; undefined when not set. Production refuses to seed without it. */
  get SEED_DEMO_PASSWORD() {
    return read("SEED_DEMO_PASSWORD");
  },
  /** Scraped products for the seed (D13-A3); undefined = generated products only. */
  get SEED_SCRAPED_DIR() {
    return read("SEED_SCRAPED_DIR");
  },
  /** Product images by SKU for the seed (issue 313); undefined = none. */
  get SEED_IMAGES_DIR() {
    return read("SEED_IMAGES_DIR");
  },

  /** Meilisearch base URL — server-side only. */
  get MEILI_HOST() {
    return read("MEILI_HOST");
  },
  /** Meilisearch key (master key locally, a scoped key on the server). */
  get MEILI_API_KEY() {
    return read("MEILI_API_KEY");
  },

  /** S3 API of the media storage (product images, invoice PDFs): Garage locally and on the server. */
  get S3_ENDPOINT() {
    return read("S3_ENDPOINT");
  },
  /** Must match `s3_region` in deploy/garage/garage.toml (`garage`). */
  get S3_REGION() {
    return read("S3_REGION");
  },
  /** One bucket per environment (`horeca-media`). */
  get S3_BUCKET() {
    return read("S3_BUCKET");
  },
  /** The app key: read/write on that one bucket only (printed once by scripts/garage-setup.sh). */
  get S3_ACCESS_KEY_ID() {
    return read("S3_ACCESS_KEY_ID");
  },
  get S3_SECRET_ACCESS_KEY() {
    return read("S3_SECRET_ACCESS_KEY");
  },
  get S3_FORCE_PATH_STYLE() {
    return read("S3_FORCE_PATH_STYLE");
  },

  /** Sender of every e-mail, e.g. "HoReCa Marketplace <no-reply@…>". */
  get EMAIL_FROM() {
    return read("EMAIL_FROM");
  },
  /** SMTP server (Mailpit in every environment), e.g. smtp://127.0.0.1:1025. Required by the worker. */
  get SMTP_URL() {
    return read("SMTP_URL");
  },

  /** mock-services gateway base URL as seen from web and worker (decision 012 §6). */
  get PAYMENT_GATEWAY_URL() {
    return read("PAYMENT_GATEWAY_URL");
  },
  get PAYMENT_GATEWAY_API_KEY() {
    return read("PAYMENT_GATEWAY_API_KEY");
  },
  /** HMAC-SHA256 secret for payment callbacks (shared with mock-services). */
  get PAYMENT_WEBHOOK_SECRET() {
    return read("PAYMENT_WEBHOOK_SECRET");
  },
  get PAYMENT_CALLBACK_URL() {
    return read("PAYMENT_CALLBACK_URL");
  },
  /** mock-services supplier stock API base URL (decision 012 §7). */
  get SUPPLIER_API_URL() {
    return read("SUPPLIER_API_URL");
  },
  /** Sent by web and worker as `Authorization: Bearer …`; mock-services checks it. */
  get SUPPLIER_API_KEY() {
    return read("SUPPLIER_API_KEY");
  },

  /** mock-services only: listen port (4010). */
  get MOCK_SERVICES_PORT() {
    return read("MOCK_SERVICES_PORT");
  },
  /** mock-services only: listen address. */
  get MOCK_SERVICES_HOST() {
    return read("MOCK_SERVICES_HOST");
  },
  /** mock-services only: raw JSON, see src/mock-services/config.ts. */
  get MOCK_SUPPLIER_BEHAVIOUR() {
    return read("MOCK_SUPPLIER_BEHAVIOUR");
  },
  /** mock-services only: quantity for SKUs outside its seed data. */
  get MOCK_DEFAULT_STOCK() {
    return read("MOCK_DEFAULT_STOCK");
  },
  /** mock-services: where the buyer's browser reaches the gateway (hosted page links). */
  get MOCK_GATEWAY_PUBLIC_URL() {
    return read("MOCK_GATEWAY_PUBLIC_URL");
  },
  /** mock-services: the gateway admin's basic auth; `undefined` = admin closed. */
  get MOCK_GATEWAY_ADMIN_USER() {
    return read("MOCK_GATEWAY_ADMIN_USER");
  },
  get MOCK_GATEWAY_ADMIN_PASSWORD() {
    return read("MOCK_GATEWAY_ADMIN_PASSWORD");
  },

  /** AI stretch features; off unless explicitly "true". */
  get AI_ENABLED() {
    return read("AI_ENABLED");
  },
  get ANTHROPIC_API_KEY() {
    return read("ANTHROPIC_API_KEY");
  },
  get ANTHROPIC_MODEL() {
    return read("ANTHROPIC_MODEL");
  },
  get GROQ_API_KEY() {
    return read("GROQ_API_KEY");
  },
  get GROQ_MODEL() {
    return read("GROQ_MODEL");
  },
  get AI_HOURLY_LIMIT_PER_SUPPLIER() {
    return read("AI_HOURLY_LIMIT_PER_SUPPLIER");
  },
  get AI_SEARCH_HOURLY_LIMIT() {
    return read("AI_SEARCH_HOURLY_LIMIT");
  },
  get AI_DAILY_COST_CAP_USD_CENTS() {
    return read("AI_DAILY_COST_CAP_USD_CENTS");
  },

  /** For code that works without a value (dev tools; health reports "unknown" instead of failing). */
  has(key: Key): boolean {
    return raw(key) !== undefined;
  },
};
