/**
 * Our own ESLint rules (mentor review MR-B2): code that runs in the browser must not pull server code in.
 *
 * - `local/no-server-values-in-client`: a Client Component (a file that starts with "use client") imports from
 *   `@/server/*` only Server Actions (`@/server/actions/*`) and types. With `{ everyFile: true, allow }` the same
 *   holds for every file of a folder (`src/lib`, which Client Components import), except the modules in `allow`.
 * - `local/browser-safe-imports`: the modules in BROWSER_SAFE_SERVER_MODULES may import only zod, `@/lib/*` and each
 *   other — so whatever reaches the browser through them can never reach the database, storage, search, jobs,
 *   e-mail, configuration or Node built-ins.
 *
 * Why not `import "server-only"` in the database / storage / search entry files, as the review suggests: that package
 * throws as soon as it is loaded outside Next.js, and the worker, migrate, seed and Vitest all run outside Next.js
 * and all use the database.
 */
import path from "node:path";

/** Pure, framework-free server modules that `src/lib` (and so the browser) may use: arithmetic, constants, schemas. */
export const BROWSER_SAFE_SERVER_MODULES = [
  "@/server/domain/attributes",
  "@/server/domain/errors",
  "@/server/domain/money",
  "@/server/domain/product-status",
  "@/server/storage/keys",
];

/** "@/server/domain/money" → "src/server/domain/money.ts", for the `files` of a config block. */
export const browserSafeFiles = () =>
  BROWSER_SAFE_SERVER_MODULES.map((m) => `${m.replace(/^@\//, "src/")}.ts`);

/** True for `import type …` and for an import whose every named specifier is `type`. */
function isTypeOnly(node) {
  if (node.importKind === "type") return true;
  return (
    node.specifiers.length > 0 &&
    node.specifiers.every((s) => s.importKind === "type")
  );
}

/** "use client" in the directive prologue (the leading string statements of the file). */
function isClientModule(program) {
  for (const statement of program.body) {
    if (statement.type !== "ExpressionStatement" || !statement.directive)
      return false;
    if (statement.directive === "use client") return true;
  }
  return false;
}

/** The import as an `@/…` path: kept as it is, or a relative path resolved against the file (null outside src/). */
function asAliasPath(context, from) {
  if (from.startsWith("@/")) return from;
  if (!from.startsWith(".")) return null;
  const absolute = path.resolve(path.dirname(context.filename), from);
  const fromSrc = path.relative(path.join(context.cwd, "src"), absolute);
  if (fromSrc.startsWith("..")) return null;
  return `@/${fromSrc
    .split(path.sep)
    .join("/")
    .replace(/\.(ts|tsx)$/, "")}`;
}

/** @type {import("eslint").Rule.RuleModule} */
const noServerValuesInClient = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Code that runs in the browser imports only Server Actions and types from @/server.",
    },
    schema: [
      {
        type: "object",
        properties: {
          everyFile: { type: "boolean" },
          allow: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      value:
        'Browser code may import only Server Actions (@/server/actions/*) or types from @/server — not values from "{{from}}". Move the value to src/lib (MR-B2, eslint-local-rules.mjs).',
    },
  },
  create(context) {
    const { everyFile = false, allow = [] } = context.options[0] ?? {};
    if (!everyFile && !isClientModule(context.sourceCode.ast)) return {};
    return {
      ImportDeclaration(node) {
        const from = asAliasPath(context, node.source.value);
        if (from === null || !from.startsWith("@/server/")) return;
        if (from.startsWith("@/server/actions/") || isTypeOnly(node)) return;
        if (allow.includes(from)) return;
        context.report({ node, messageId: "value", data: { from } });
      },
    };
  },
};

/** @type {import("eslint").Rule.RuleModule} */
const browserSafeImports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A browser-safe server module imports only zod, @/lib/* and the other browser-safe modules.",
    },
    schema: [],
    messages: {
      forbidden:
        '"{{from}}" may not be imported here: this module is used by browser code (BROWSER_SAFE_SERVER_MODULES in eslint-local-rules.mjs), so it imports only zod, @/lib/* and the other modules of that list.',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (isTypeOnly(node)) return;
        const raw = node.source.value;
        const from = asAliasPath(context, raw) ?? raw;
        const allowed =
          from === "zod" ||
          from.startsWith("@/lib/") ||
          BROWSER_SAFE_SERVER_MODULES.includes(from);
        if (!allowed)
          context.report({ node, messageId: "forbidden", data: { from: raw } });
      },
    };
  },
};

export const localRules = {
  rules: {
    "no-server-values-in-client": noServerValuesInClient,
    "browser-safe-imports": browserSafeImports,
  },
};
