/**
 * Commit messages (mentor review MR-F1): Conventional Commits, a scope from the list below (or none), and a footer
 * line "Refs <ID>" that names the task: a TASKS.md ID (`Refs D15-B3`), a mentor-review ID (`Refs MR-F1`) or an issue
 * (`Refs issue 289`). We write "issue N", never "#N", in commit messages (team rule). `chore(deps)` needs no Refs.
 */

/**
 * The scopes used so far, with synonyms merged (invoice → invoices, specification → spec, form → forms,
 * csv-import / import → csv), plus `claude` for the Claude Code setup (MR-G2). A new area adds its scope here.
 */
export const SCOPES = [
  "a11y",
  "admin",
  "agreements",
  "ai",
  "app",
  "auth",
  "authz",
  "badges",
  "buyer",
  "cart",
  "catalogue",
  "categories",
  "checkout",
  "claude",
  "company",
  "csv",
  "db",
  "decisions",
  "deploy",
  "deps",
  "design",
  "dev",
  "diagrams",
  "docker",
  "domain",
  "e2e",
  "email",
  "env",
  "forms",
  "gateway",
  "health",
  "i18n",
  "images",
  "invoices",
  "jobs",
  "ledger",
  "lint",
  "logging",
  "members",
  "mock-services",
  "money",
  "nginx",
  "orders",
  "payments",
  "pdf-probe",
  "pricing",
  "products",
  "rfq",
  "scraper",
  "scripts",
  "search",
  "security",
  "seed",
  "shell",
  "smoke",
  "spec",
  "stock",
  "storage",
  "supplier",
  "suppliers",
  "table",
  "tasks",
  "ui",
];

export const REFS_MESSAGE =
  'add a footer line "Refs <ID>": a TASKS ID (Refs D15-B3), a mentor-review ID (Refs MR-F1) or an issue (Refs issue 289)';

/** The `refs-footer` rule: a line that starts with "Refs " and names something; `chore(deps)` is exempt. */
export function refsFooter(parsed) {
  if (parsed.type === "chore" && parsed.scope === "deps") return [true];
  return [/^Refs \S/m.test(parsed.raw ?? ""), REFS_MESSAGE];
}

/** @type {import("@commitlint/types").UserConfig} */
const config = {
  extends: ["@commitlint/config-conventional"],
  plugins: [{ rules: { "refs-footer": refsFooter } }],
  rules: {
    "scope-enum": [2, "always", SCOPES],
    "refs-footer": [2, "always"],
  },
};

export default config;
