import path from "node:path";
import { RuleTester } from "eslint";
import nextTs from "eslint-config-next/typescript";
import { describe, it } from "vitest";
import {
  BROWSER_SAFE_SERVER_MODULES,
  localRules,
} from "../eslint-local-rules.mjs";

// MR-B2: our ESLint rules that keep server code out of the browser. The TypeScript parser comes from the Next.js
// config we already use (no new dependency).
const parser = nextTs.find((c) => c.languageOptions?.parser)?.languageOptions
  ?.parser;
if (!parser) throw new Error("no TypeScript parser in eslint-config-next");

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { parser, ecmaVersion: 2022, sourceType: "module" },
});
const file = (rel: string) => path.join(process.cwd(), rel);
const CLIENT = '"use client";\n';

tester.run(
  "no-server-values-in-client",
  localRules.rules["no-server-values-in-client"],
  {
    valid: [
      // A Client Component: Server Actions and types are fine.
      {
        filename: file("src/components/x.tsx"),
        code: `${CLIENT}import { payOrderAction } from "@/server/actions/payments";`,
      },
      {
        filename: file("src/components/x.tsx"),
        code: `${CLIENT}import type { Actor } from "@/server/auth/actor";`,
      },
      {
        filename: file("src/components/x.tsx"),
        code: `${CLIENT}import { type Cents } from "@/server/domain/money";`,
      },
      // Not a Client Component (no option): server values are fine.
      {
        filename: file("src/app/page.tsx"),
        code: `import { withTx } from "@/server/db/client";`,
      },
      // everyFile + allow (src/lib): the browser-safe modules are allowed.
      {
        filename: file("src/lib/x.ts"),
        code: `import { sumAmounts } from "@/server/domain/money";`,
        options: [{ everyFile: true, allow: BROWSER_SAFE_SERVER_MODULES }],
      },
    ],
    invalid: [
      {
        filename: file("src/components/x.tsx"),
        code: `${CLIENT}import { sumAmounts } from "@/server/domain/money";`,
        errors: [{ messageId: "value" }],
      },
      {
        filename: file("src/components/x.tsx"),
        code: `'use client';\nimport { db } from "@/server/db/client";`,
        errors: [{ messageId: "value" }],
      },
      // A relative path into src/server counts too.
      {
        filename: file("src/components/domain/x.tsx"),
        code: `${CLIENT}import { db } from "../../server/db/client";`,
        errors: [{ messageId: "value" }],
      },
      // src/lib (everyFile): a server module outside the list.
      {
        filename: file("src/lib/x.ts"),
        code: `import { withTx } from "@/server/db/client";`,
        options: [{ everyFile: true, allow: BROWSER_SAFE_SERVER_MODULES }],
        errors: [{ messageId: "value" }],
      },
    ],
  },
);

tester.run("browser-safe-imports", localRules.rules["browser-safe-imports"], {
  valid: [
    {
      filename: file("src/server/domain/product-status.ts"),
      code: `import { z } from "zod";\nimport { Conflict } from "./errors";\nimport type { X } from "@/lib/schemas/product";`,
    },
    {
      filename: file("src/server/domain/money.ts"),
      code: `import type { Tx } from "@/server/db/client";`,
    },
  ],
  invalid: [
    {
      filename: file("src/server/domain/money.ts"),
      code: `import { withTx } from "@/server/db/client";`,
      errors: [{ messageId: "forbidden" }],
    },
    {
      filename: file("src/server/domain/money.ts"),
      code: `import { readFile } from "node:fs/promises";`,
      errors: [{ messageId: "forbidden" }],
    },
    {
      filename: file("src/server/domain/errors.ts"),
      code: `import { log } from "../logger";`,
      errors: [{ messageId: "forbidden" }],
    },
  ],
});
