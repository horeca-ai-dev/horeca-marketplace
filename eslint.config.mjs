import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import {
  BROWSER_SAFE_SERVER_MODULES,
  browserSafeFiles,
  localRules,
} from "./eslint-local-rules.mjs";

// Architecture rules from CLAUDE.md ("Architecture rules" 1 and 14).
const NEXT_PUBLIC_MESSAGE =
  "NEXT_PUBLIC_* variables are forbidden: they are frozen at build time and we ship one image for staging and production. Pass the value from a Server Component (CLAUDE.md rule 14).";

const nextPublicBans = [
  {
    selector: "Identifier[name=/^NEXT_PUBLIC_/]",
    message: NEXT_PUBLIC_MESSAGE,
  },
  {
    selector: "Literal[value=/^NEXT_PUBLIC_/]",
    message: NEXT_PUBLIC_MESSAGE,
  },
  {
    selector: "TemplateElement[value.raw=/^NEXT_PUBLIC_/]",
    message: NEXT_PUBLIC_MESSAGE,
  },
];

const PROCESS_ENV_MESSAGE =
  "Read configuration only through src/env.ts (CLAUDE.md rule 14).";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,

  // process.env and NEXT_PUBLIC_* are forbidden everywhere…
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}"],
    // This file has to spell the banned prefix out to define the rule.
    ignores: ["eslint.config.mjs"],
    rules: {
      "no-restricted-properties": [
        "error",
        // Also catches `const { env } = process` and `process["env"]`.
        { object: "process", property: "env", message: PROCESS_ENV_MESSAGE },
      ],
      "no-restricted-syntax": ["error", ...nextPublicBans],
    },
  },
  // …except src/env.core.ts, the single place that reads process.env (NEXT_PUBLIC_ stays banned there too),
  // the Testcontainers global setup, which does not read configuration: it WRITES the throw-away
  // database's addresses for the test workers and the migrate child process (they inherit process.env),
  // tests/e2e/env.ts, the E2E tooling's own single place (where the tests run and as whom — no app config),
  // and Claude Code's edit hook, which reads only CLAUDE_PROJECT_DIR (set by Claude Code, not app config).
  {
    files: [
      "src/env.core.ts",
      "tests/integration/global-setup.ts",
      "tests/e2e/env.ts",
      ".claude/hooks/post-edit.mjs",
    ],
    rules: {
      "no-restricted-properties": "off",
    },
  },

  // Logging goes through src/server/logger.ts (pino, D3-B3): no console.* in application code or tests.
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.ts"],
    rules: { "no-console": "error" },
  },

  // Next.js-only code reads configuration through src/env.ts (`server-only`), never env.core directly,
  // so a Client Component that imports configuration fails the build.
  {
    files: ["src/app/**", "src/components/**", "src/instrumentation.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/env.core", "**/env.core"],
              message:
                "Import configuration from @/env (server-only) in Next.js code.",
            },
          ],
        },
      ],
    },
  },

  // Rules that need the types (mentor review MR-C1): a switch over a union must handle every member or have a
  // `default` (a new status or error code then fails lint where nobody handles it), and a promise must be awaited,
  // returned or explicitly `void`ed. Only src/: type information makes linting slower.
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true },
      ],
      "@typescript-eslint/no-floating-promises": "error",
    },
  },

  // Browser code cannot pull in server code (mentor review MR-B2; the rules and the why: eslint-local-rules.mjs).
  // A Client Component imports only Server Actions and types from @/server …
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { local: localRules },
    rules: { "local/no-server-values-in-client": "error" },
  },
  // … and so does src/lib, which Client Components import — except the pure modules of the list …
  {
    files: ["src/lib/**/*.{ts,tsx}"],
    ignores: ["src/lib/**/*.test.ts"],
    rules: {
      "local/no-server-values-in-client": [
        "error",
        { everyFile: true, allow: BROWSER_SAFE_SERVER_MODULES },
      ],
    },
  },
  // … which in turn import only zod, @/lib/* and each other.
  {
    files: browserSafeFiles(),
    rules: { "local/browser-safe-imports": "error" },
  },

  // The domain layer is framework-free (CLAUDE.md rule 1).
  {
    files: ["src/server/domain/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next",
              message: "src/server/domain must not import Next.js.",
            },
            {
              name: "react",
              message: "src/server/domain must not import React.",
            },
            {
              name: "react-dom",
              message: "src/server/domain must not import React.",
            },
          ],
          patterns: [
            {
              group: ["next/*", "react/*", "react-dom/*"],
              message: "src/server/domain must not import Next.js or React.",
            },
            {
              group: ["@/app", "@/app/*", "**/app", "**/app/*"],
              message: "src/server/domain must not import from src/app.",
            },
          ],
        },
      ],
    },
  },

  // mock-services plays EXTERNAL systems (decision 012 §8): it must never read our database or reuse
  // our domain code. Allowed from src/server: the logger and the pure seed data files.
  {
    files: ["src/mock-services.ts", "src/mock-services/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "pg", message: "mock-services has no database." },
            { name: "pg-boss", message: "mock-services has no job queue." },
          ],
          patterns: [
            {
              group: ["drizzle-orm", "drizzle-orm/*"],
              message: "mock-services has no database.",
            },
            {
              group: [
                "@/server/db/client",
                "@/server/db/tx",
                "@/server/db/schema",
                "@/server/db/schema/*",
                "@/server/db/queries/*",
                "@/server/domain/*",
                "@/server/jobs/*",
                "@/server/auth/*",
                "@/server/storage/*",
                "@/app/*",
              ],
              message:
                "mock-services is an external system: only @/server/logger and the seed DATA files (@/server/db/seed/*-data) may be imported.",
            },
          ],
        },
      ],
    },
  },

  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    // Bundled worker / migrate entries (pnpm build:entries):
    "dist/**",
    "next-env.d.ts",
    // Playwright's output (pnpm test:e2e):
    "playwright-report/**",
    "test-results/**",
    // Planning documents and drafts (not part of the app):
    "docs/**",
  ]),
]);

export default eslintConfig;
