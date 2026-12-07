---
name: new-action
description: Recipe for adding a new write action (a Server Action backed by a domain function) — the five places it touches, in order. Use when asked to add an action such as "cart.clear" or "ledger.recordX", or when the user types /new-action <area>.<verb>.
argument-hint: <area>.<verb> — what it does
---

# /new-action $ARGUMENTS

Adds one **write** action named `<area>.<verb>` (the name of its `policy.can` action and its matrix row). The cart
(`cart.addItem` / `.updateItem` / `.removeItem`) is the worked example: read its five pieces before writing yours.
Reads need no action — a Server Component calls the domain query inside `withTx(actor)` (CLAUDE.md rule 4).

## 0. Before writing

- Name the task ID (TASKS, `MR-…`). For who may do what, the spec is `permission-matrix.md`; for orders, money,
  contracts or payments also read decision 012 and `money-rules.md`. The plan comes first if it is over ~50 lines.
- Read `.claude/rules/domain.md` (CLAUDE.md rules 2, 3, 6–10, 13, 16) and `.claude/rules/testing.md`.
- **Existing area** (`cart`, `ledger`, …): add to its existing files in every step below, and update the header
  comment of each file that lists its matrix actions. **New area**: new files with those names.
- Decide and write down: **who** may do it (B / S / P, owner or every member), **what resource** it names and
  who owns it, the **status preconditions** (→ 409 with which `Conflict` reason), whether it **changes money**
  (then `src/server/domain/money.ts` only), whether it **changes a state** (then only through its transition function:
  `transitionSubOrder`, `transitionProduct`), and whether it has **side effects** (then a job, `enqueue(tx, …)` in the same transaction).
- A new table or column = a migration: stop and plan it separately (`.claude/rules/database.md`).

## 1. Zod schema — `src/lib/schemas/<area>.ts`

- `z.strictObject({ … })` (unknown keys rejected), exported as `<verb><Thing>Schema`, plus
  `export type <Verb><Thing>Input = z.input<typeof …>`.
- **Never** `orgId` / `supplierId` / `buyerId` of the ACTOR in the input (rule 3). Name the resource (a product,
  a sub-order) by its id; the organization comes from the session.
- An action without input still gets a schema: `z.strictObject({})` (the client calls `someAction({})`), so the
  four-line action and `parseInput` stay the same everywhere.
- A short JSDoc: what it does and its rules. Model: `addCartItemSchema` in `src/lib/schemas/cart.ts`.

## 2. Permission — two rows that must agree

- `docs/decisions-9-11/permission-matrix.md` §2, the right subsection: a row
  `| \`<area>.<verb>\` | B* | <ownership> | <status preconditions> | <audited?> |`
  (notation: B / S / P, `o` owner, `m` member, `*` both). Or extend an existing combined row
  (`` `cart.view` / `.addItem` / `.example` ``) when the Allowed / Ownership cells are the same — both parse.
- `src/server/domain/policy.ts` → `PERMISSIONS`: `"<area>.<verb>": buyerSide` (or `supplierSide`,
  `platformOnly`, or `{ buyer: "owner" }` …), next to its area's rows.
- `src/server/domain/policy-matrix.test.ts` reads the document and fails if the two differ — run it now.

## 3. Domain function — `src/server/domain/<area>.ts`

```ts
export async function <verb><Thing>(tx: Tx, actor: Actor, rawInput: <Verb><Thing>Input): Promise<…> {
  assertCan(actor, "<area>.<verb>");              // 1. who (before anything is read)
  const input = parseInput(<verb><Thing>Schema, rawInput); // 2. Zod again: the domain is a boundary too
  // 3. load the resource through `tx` (RLS hides foreign rows → NotFound, never Forbidden);
  //    for a resource with an owner: assertCan(actor, "<area>.<verb>", { orgId: row.ownerOrgId })
  // 4. status preconditions → throw new Conflict("<REASON>")
  // 5. write; money only via money.ts; state only via its transition function; jobs via enqueue(tx, …)
  // 6. return what the screen needs (a view type from the schema file), never internal ids it should not see
}
```

- Only `tx` — never the global `db`; no `fetch` / gateway / storage call inside (rule 11: that is a job).
- Errors are the typed ones of `src/server/domain/errors.ts`: `NotFound`, `Forbidden`, `Conflict(reason)`,
  `Validation(fieldErrors)`. A **new `Conflict` reason** goes into `CONFLICT_REASONS` (and the area's list in
  `src/lib/<area>/errors.ts`, if it has one) **and** gets its text in
  `messages/sr-Latn-ME.json` → `errors.conflict.reason` (Montenegrin, "Vi"/"Vaš" capitalised).
- An audited action (column "Audited" of the matrix) writes its audit row in the same transaction
  (`src/server/domain/audit.ts`).
- A **read** that can come back empty because of RLS is wrapped with `warnIfEmptyRead()`
  (`src/server/db/rls-debug.ts`; logs the RLS context locally). Model: `src/server/domain/agreements.ts`.
- Model: `removeCartItem` in `src/server/domain/cart.ts`.

## 4. Server Action — `src/server/actions/<area>.ts`

```ts
export const <verb><Thing>Action = actorAction
  .inputSchema(<verb><Thing>Schema)
  .action(({ ctx, parsedInput }) => withTx(ctx.actor, (tx) => <verb><Thing>(tx, ctx.actor, parsedInput)));
```

- The file starts with `"use server"`. **No logic** here: Zod → actor (from the session) → `withTx` → domain.
- A Client Component may import it (`local/no-server-values-in-client` allows `@/server/actions/*` only).
- Model: `src/server/actions/cart.ts`.

## 5. Tests

1. **Integration** — in the area's `tests/integration/<area>.test.ts` (a new `<area>-<verb>.test.ts` when that
   file is already long), real Postgres via Testcontainers; never mock the database. The happy path through
   `withTx(actor)`, and every failure: another organization's resource or another organization type →
   `NotFound`; a member on an **owner-only** row → `Forbidden` (only those rows have it); each status
   precondition → `Conflict` with its reason; bad input → `Validation`. Check that a refused call changed nothing, and
   let each test set up what it needs (it must pass alone, with `-t`). If it changes
   money: the amounts and the ledger. Model: `tests/integration/cart.test.ts` (fixtures inserted with the owner
   pool, `stopWebBoss()` in `afterAll` if a service enqueues).
2. **Authorization matrix** — `tests/integration/authz-matrix.test.ts` → `CASES`: one case
   `{ action, target: "context" | { owners: [ORG.…] }, call: (tx, a) => … }`; a deviation only with a `why`.
   (If the service cannot run inside a rolled-back transaction, add it to `COVERED_ELSEWHERE` with the reason.)
3. **Action wrapper** — a unit test like `src/server/actions/payments.test.ts` (`vi.mock("server-only")`, mock
   `resolveActor` and the domain function) when the action does more than the four lines above. Without it the
   action itself runs in no test (only typecheck): fine for the plain four lines, say so in the PR.
4. A money or state-machine change: a fast-check property test (`.claude/rules/testing.md`).

**Mutation check:** break code that only the new function decides (its `where` clause, a precondition, the
`parseInput`) and see a test fail; restore from a copy you saved first — **never `git checkout`**. Dropping the
`assertCan` is caught only when nothing else stops the call: when the function ends in a read with the same rule
(e.g. `getCart` → `cart.view`) or RLS hides the rows anyway, no test can see it — keep it as the first line and say
so in the PR.

After each step run `npx prettier --write` on the files you touched — the edit hook runs ESLint, not Prettier.

## 6. Finish

- `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, `pnpm test`, `pnpm test:integration`.
- Ask the **`domain-reviewer`** agent for a second read of the diff and fix what it finds.
- Changed a contract Member A builds on (`src/lib/schemas/*`)? `git fetch` + a trial merge with `origin/main`
  before pushing, and a short note for Member A.
