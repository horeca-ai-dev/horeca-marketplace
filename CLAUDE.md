@AGENTS.md

# CLAUDE.md — working agreement for Claude in this repository

You are helping a **team of two** build the **HoReCa B2B Marketplace** in a **3-week (21-day, 7 days a week)** practical phase (AI-DEV 2026, DevelopersLab · Coinis). Both members must be able to explain every line you help write. Optimise for **correct, small, understandable, tested** — not for the biggest feature list.

## Project in one paragraph
A multi-vendor B2B web platform; everything except login/registration requires login. Suppliers (companies **onboarded by the platform admin**; public registration is for **buyers only**) list products manually or via CSV import; **stock comes only from each supplier's API** (mocked). Buyers (HoReCa companies) search one structured catalogue and check out **once** for products from **several suppliers**, choosing a **purchase mode per supplier group**: **direct** (under an active contract — buyer and supplier settle outside the platform) or **platform** (card payment through the mock gateway; the platform pays the supplier later); without a contract the buyer can **request one**. The platform splits the checkout into **per-supplier sub-orders** with independent statuses and modes, computes the **platform commission** on every sub-order, records what each supplier is owed (or owes) in an **append-only ledger**, and issues **one pro-forma invoice PDF for the platform part** of an order. A platform admin creates suppliers, manages categories and commission, records supplier payouts and commission payments. **No real money flows.** Decision 012 (`docs/decisions/012-purchase-modes-payments-stock.md`) is the source for modes, contracts, payments and stock. Stretch features are only built after the MVP gate (see `TASKS.md`).

## Read these first
| File | Use it for |
|---|---|
| `docs/specification/` | The programme's specification (filled in on D3; it links to the decision files instead of copying them). Until it exists, `docs/decisions-9-11/` + `APPLIED.md` are the source of truth for the schema, permissions and money |
| `TASKS.md` | Timeline, gates, stretch order, today's tasks |
| `docs/mentor-review-plan.md` | The mentor review (02.12) turned into work: phase 1 + 2 items (`MR-…` IDs, per member, ticked there), what is already done, what stays as it is. **Read it at the start of a session** — until G4 (11.12) these items come before stretch work |
| `DESIGN.md` | UI tokens, components, screens, copy, accessibility |
| `README.md` | Setup, environment rules, deployment, known limitations |
| `docs/decisions-9-11/` | Decisions 9–11: `DECISIONS-9-11.md`, `permission-matrix.md`, `money-rules.md` + `money-vectors.json`, `seed-categories.md`, schema drafts (`schema/*.ts`, `schema/rls.sql`), RLS tests — **source for the schema, policies and money code** |
| `docs/decisions/` | ADRs for later decisions — why things are the way they are. **012** (purchase modes, contracts, card payments, stock, onboarding, language) wins over older text everywhere; its schema / policy consequences are listed per task in `APPLIED.md` §4. **013** (S3-compatible storage via self-hosted Garage) replaces decision J (media on a Docker volume) |
| `.claude/` · `docs/open-questions.md` | `rules/`: the full architecture, infrastructure, testing and area security rules, the project layout and the less frequent commands — loaded automatically for matching files · `settings.json`: blocked commands (force push, push to `main`, `--no-verify`, `drizzle-kit push`, `down -v`, reading `.env`) and a hook that lints every `.ts` / `.tsx` file Claude edits · `skills/new-action`: the recipe for a new action (`/new-action <area>.<verb>`) · `agents/domain-reviewer`: a second read of backend changes · questions still open with the mentors |

Before implementing: **name the task ID and spec section** it belongs to and read that part of the spec. If the spec is silent or wrong, **propose a spec change** instead of silently deviating.

## Stack (decided — do not substitute)
Next.js 16.4 (App Router) · TypeScript strict · Node.js 26 LTS · PostgreSQL 16 · Drizzle ORM · Better Auth (organization plugin) · Zod · next-safe-action · next-intl (decision 012) · Tailwind + shadcn/ui · TanStack Table · React Hook Form · Meilisearch 1.56 · pg-boss (job queue inside PostgreSQL — no Redis) · **media in S3-compatible object storage — self-hosted Garage 2.5** (`dxflrs/garage:v2.5.0`, decision 013), reached only through the S3 API in `src/server/storage` + sharp (3 WebP sizes) · Playwright (PDF rendering in the worker, and E2E tests) · React Email · SMTP to Mailpit in every environment · pino · Vitest · Testcontainers · fast-check · Docker Compose · GitHub Actions · GHCR · Nginx · Tailscale.
**Versions:** exact versions pinned (no `^`) — record the pinned pg-boss and Better Auth versions here, since behaviour was checked against them (**Better Auth 1.7.20**, **pg-boss 12.38.2** — needs `@opentelemetry/api` as a peer; worker runs with `reindex: false`, see `src/server/jobs/boss.ts`); a new dependency or upgrade must be **at least two weeks old** — except security releases of things we already use. Fallback if a library does not support Node 26: Node 24.
**Next.js 16 specifics:** check the 16.4 docs before using any Next.js API (16.x is newer than much training data) · Cache Components **off**, every page dynamic · route guards in layouts + `proxy.ts` (Next 16's name for middleware), which also sets the Content-Security-Policy with a per-request nonce · `serverActions.allowedOrigins` = both domains.

## Commands
```
pnpm install
docker compose -f docker-compose.dev.yml up -d   # Postgres (+ init script with the 3 logins), Meilisearch, Mailpit, Garage
pnpm db:migrate          # apply migrations
pnpm db:seed             # category tree + demo organizations, users, generated products with dummy images (needs Garage; the worker writes the sizes) and one active demo contract (safe to repeat); production needs a real SEED_DEMO_PASSWORD; SEED_SCRAPED_DIR=.seed-private/scraped also adds the scraped products (D13-A3)
pnpm dev                 # web app → http://localhost:3000
pnpm worker:dev          # pg-boss worker (separate terminal)
pnpm mock:dev            # mock-services: supplier stock API → http://127.0.0.1:4010 (separate terminal; no database)
pnpm lint && pnpm typecheck && pnpm test     # before every push
pnpm test:integration    # Testcontainers: needs Docker running; starts its own Postgres (your dev database is not touched); Mailpit from Compose
```
All the others (db:generate, build:entries, format, test:rls, test:e2e, search reindex, Docker build, smoke and deploy scripts, tools): `.claude/rules/commands.md`. Keep this section accurate — update it in the same PR that changes a command.

## Project layout
`src/app` routes & UI · `src/components` · `src/i18n` · `src/server/{domain,db,jobs,search,email,storage,…}` (domain is framework-free) · `src/lib` shared schemas · `src/env.core.ts` / `src/env.ts` · `src/worker.ts` · `src/mock-services*` · `messages/` — annotated tree: `.claude/rules/layout.md`.

## Architecture rules (non-negotiable)
The full text of each rule is in `.claude/rules/` (loaded when you touch matching files — read the file for an area before planning work there).
1. **Domain layer is framework-free.** `src/server/domain/**` never imports `next/*`, `react`, or anything from `src/app`. ESLint enforces this.
2. **Every domain function takes `(tx, actor, input)`**; never the global `db`; every database access, reads included, goes through `withTx(actor)` / `withSystemTx()` (that is where the RLS context is set) → `domain.md`.
3. **Actor comes from the session**, re-checked against `member` on every request; never `orgId` / `supplierId` / `buyerId` from input → `domain.md`.
4. **Reads** = Server Components calling domain queries; **writes** = next-safe-action Server Actions (Zod → actor → `withTx()` → domain function), no business logic in actions → `ui.md`.
5. **Route handlers only** for the listed cases (auth, uploads, CSV downloads, media, PDF, health, payment callback); the mock gateway and stock API live in `mock-services` → `jobs-and-integrations.md`.
6. **Authorization in the domain layer** (`policy.can`); foreign → 404, role → 403, status → 409, input → 422; RLS second; every new action / route gets a permission-matrix row and a `PERMISSIONS` row → `domain.md`.
7. **Money:** integer cents, all arithmetic only in `src/server/domain/money.ts`, half-up rounding in exactly two places, commission on the net, snapshotted → `domain.md`.
8. **Snapshots:** order lines and the delivery address are copied at checkout; history never joins live product data → `domain.md`.
9. **Ledger is append-only** — corrections are new entries → `domain.md`.
10. **State changes only through one `transition()`** per state machine (exception: `app.system_cancel_sub_order`) → `domain.md`.
11. **Side effects run as jobs** enqueued in the same transaction, IDs only, idempotent; no external call inside a transaction → `jobs-and-integrations.md`.
12. **Search only through `searchProducts()`**; Postgres is the source of truth → `jobs-and-integrations.md`.
13. **Validation:** Zod at every boundary, no mass assignment → `domain.md`.
14. **Configuration:** read env **only** through `src/env.ts` (Next.js code; `server-only`) or `src/env.core.ts` (code that the worker, migrate, drizzle-kit or Vitest also load) — both Zod-validated; each entry point calls `assertEnv(role)` at startup. **Never introduce `NEXT_PUBLIC_*` variables** — they are frozen at build time and we build one image for staging and production. If the browser needs a value, pass it from a Server Component.
15. **Migrations:** never edit a merged one; RLS, grants and triggers are SQL migrations in the same chain; every new table gets RLS, a matrix entry and RLS tests in the same PR → `database.md`.
16. **Errors:** typed domain errors; actions return `{ ok: false, code, message }`; never swallow, never leak stack traces → `domain.md`.
17. **Dependencies:** never add one without asking, saying why, and checking it is maintained. *`next-intl` (decision 012) is pinned at **4.15.1**; the install scripts of its transitive `@swc/core` and `@parcel/watcher` stay disabled (`pnpm-workspace.yaml`). shadcn/ui components are added by copying the source into `src/components/ui` and rewriting it onto our token names — never `shadcn init`, which writes its own theme into `globals.css`.*
- **Testing:** critical logic (money, splitting, commission, state machines, CSV, authorization, search visibility, payment events, contracts) needs tests; a bug fix starts with a failing test; never mock the database → `testing.md` (RLS tests: `database.md`).
- **Infrastructure:** traffic path, Garage, `127.0.0.1:` ports, no Redis, health, separate environments, Chromium only in the worker, log rotation, mock-services → `ops.md`.

## Security rules
- **Never** commit or paste secrets, API keys or real personal data. `.env*` is git-ignored; document variables in `.env.example`.
- **Auth is Better Auth — locked down.** Never hand-roll password hashing, sessions or tokens. Users cannot create or delete organizations through Better Auth's endpoints (`allowUserToCreateOrganization: false`, deletion off); organizations are created only by our **buyer registration** and by the **admin's "Create supplier"** (`createSupplier`: the owner's user row without a password, inserted in the same transaction as the company, so no session starts; a set-password token in Better Auth's `verification` table — its own generator and format — valid 7 days, the link shown once to the admin; Better Auth hashes the password when the owner sets it). `trustedOrigins` = both domains; client-IP header configured for its rate limiter; `REGISTRATION_OPEN` can close registration. Production seed passwords come from env; the seed refuses to run without them.
- Legal/tax specifics (VAT rates, PIB format, fiscalization): say what you are unsure of and mark it **"verify"**.
- Area rules (uploads, CSV export, rate limits, security headers, audit log, card data, AI) are in `.claude/rules/` (`jobs-and-integrations.md`, `ui.md`, `domain.md`).

## Git and process
- Trunk-based. Branches `type/issue-short-desc` (`feat/14-csv-import`); types: feat, fix, refactor, test, docs, chore, ci, infra.
- **Conventional Commits** (enforced by commitlint locally and in CI): the scope comes from the list in `commitlint.config.mjs` (or none; a new area adds its scope there), and every commit has a footer line `Refs <ID>` — a TASKS ID, a mentor-review `MR-` ID or `issue N` (never `#N`); only `chore(deps)` is exempt. Small commits. **Rebase-and-merge** (no squash) so both members' commits stay on `main`. Add `Co-authored-by:` when helping on the other's branch.
- **One PR per feature slice** (2–3 per person per day), aim < 400 changed lines (excluding generated migrations and lockfiles). No required approval: CI must be green, then the **author merges**. The other member reads merged PRs daily ("do I understand what this does and why?"); Claude Code reviews when wanted. Branches need not be up to date with `main`. No force-push to `main`.
- Fill in the PR template checklist honestly.
- Significant decision → ADR in `docs/decisions/NNN-title.md` with rejected alternatives.
- **Definition of Done (per task):** Merged through a PR with green CI (read by the other member in the daily read) · lint, typecheck and tests green · tests for critical logic · authorization matrix updated if an action/route was added · spec/README/TASKS updated if a decision changed · no secrets · both members can explain it.

## How to work with us
- **Plan before code** for anything larger than ~50 lines: files, functions, tests, risks — then wait for a go-ahead.
- **Small diffs.** One task per change. Don't refactor unrelated code.
- **Explain as you go** in plain language: what, why, trade-offs. End non-trivial changes with 2–3 "explain-back" questions.
- **State assumptions**; when blocked, ask one focused question instead of guessing.
- **Be honest:** flag bugs, risky shortcuts and missing tests in your own output. Never claim something works unless you ran it — say what you did not verify.
- Prefer boring, well-documented solutions. Match existing code style.
- Respect the **gates and stretch order in `TASKS.md`**: no stretch work while the MVP gate is red; no new features after the feature freeze.
- When reviewing: check authorization, transactions (`tx` usage), rounding, failure paths and tests first.
- **Daily explain-back:** the member who read the day's hardest PR explains it to its author (20 min); stalled questions go into `docs/explain-back.md`.
- **Scope guard:** **Do not build** wishlists, reviews, loyalty programmes, chat, shipping integration, real payments (the card gateway is a mock), fiscalization, multi-currency or native apps. Stretch features only after the MVP gate, only as listed in `TASKS.md`.

## Language
- **Montenegrin (Latin)** for everything users see: UI, e-mails, invoice PDF, validation and domain error messages, CSV import reports — through `next-intl` message catalogues from the start (no hard-coded UI strings).
- **English** for code, identifiers, comments, logs, commit messages, README, specification, ADRs and these instructions. An English UI only if time allows.

## Domain glossary
**HoReCa** hotels/restaurants/cafés · **organization** a company account (`buyer`, `supplier` or `platform`) · **member** user's membership in an organization (`owner` or `member`) · **actor** the user acting for their active organization · **sub-order** a supplier's part of an order, with its own **mode** · **mode** `direct` (buyer and supplier invoice and pay each other under an active contract; the supplier owes the commission) or `platform` (buyer pays the platform by card; the platform pays the supplier later) — chosen per supplier group in the cart · **contract** (`supplier_agreements`) a buyer–supplier agreement: `requested` → `active` | `rejected`, `active` → `ended`; an active one enables direct mode (not the same as S5 RFQ) · **commission** platform fee on sub-order net, in both modes · **payable** what the platform owes the supplier for a platform sub-order = gross − commission · **commission payment** a direct-mode supplier paying its commission (ledger +amount) · **supplier submission** sending a sub-order to the supplier's API (`pending` / `accepted` / `rejected` / `failed`) · **mock-services** our mock card gateway + supplier stock API · **ledger** append-only money entries per supplier (+ = platform owes more) · **pro-forma** non-fiscal invoice for the **platform part** of an order (platform sub-orders only), issued by the platform, **created once at checkout**, numbered by a normal sequence, rendered once (never regenerated); orders without a platform part get none · **bps** basis points (2100 = 21 %) · **PIB** Montenegrin tax ID · **IDOR** accessing another tenant's record by ID · **`tx`** the Drizzle transaction handle.
