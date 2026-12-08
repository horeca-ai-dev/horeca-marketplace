# Mentor review — plan (phases 1 and 2)

Source: the mentor review of **02.12.2026** by Jovan P. (DevOps, Coinis), a static read of `main` at `0d0661a`
(v0.16.0): [review page](https://claude.ai/artifact/VZeakjjCK3MMoZ24gR9NBA). It has 27 findings in two waves — Wave 1
before G3, Wave 2 after the demo. IDs below are the review's own, prefixed **MR-**; the letter after it is the review's
area, not a member — the member is in brackets, as in `TASKS.md` (A = Bogdan, B = Marko).

Decided 07.12.2026: we do **phase 1** (the open Wave 1 items) and **phase 2** (the Wave 2 items that are safe before
the G4 freeze, Fri 11.12). **Everything else stays as it is** — no restructuring before the demo. `TASKS.md` stays the
tracker for the programme's tasks; these items are ticked **here**.

**How to deliver one:** issue titled `MR-<ID> <short title>` → branch from fresh `main` → commits end with
`Refs MR-<ID>` → PR with `Closes #N` → the docs commit ticks the item in this file.

## Already done

| Item | What | Where |
|---|---|---|
| MR-A2 | Checkout confirms `vatRateBps` too | #232 |
| MR-A3 | `invoice.render` renders the PDF (no silent "done") | D13-B1 (#215) |
| MR-A4 | `/g0-check` and `g0.ping` deleted; smoke uses `/complete-setup` | #265 |
| MR-G1 | `CLAUDE.md` starts with `@AGENTS.md` | #265 |
| MR-D1 | Meilisearch 3 s timeout, settings at worker start, sync retries, nightly reindex | #267 |

## Phase 1 — open Wave 1 items (Tue 08.12 – Wed 09.12)

- [x] **MR-A1** (A · 1.5h · High) **Deploy only after CI passed on that commit.** `.github/workflows/deploy.yml`
  runs on `push` to `main`, in parallel with CI, so a commit with red CI can reach staging. Trigger it on
  `workflow_run` of the `CI` workflow (`conclusion == success`, event `push`, branch `main`) plus
  `workflow_dispatch`; check out `workflow_run.head_sha` instead of `github.sha`; keep `concurrency` with
  `cancel-in-progress: false`. Update README → CI/CD and the deploy step in `CLAUDE.md` if they describe the trigger.
  *Done when* a commit whose CI is red never reaches staging, and each Deploy run shows which CI run it followed.
- [x] **MR-A5** (A · 2h · High) **A rollback past a migration must pass the health gate.** `/api/health` answers
  503 when the database is *ahead* of the image (`src/server/db/queries/health.ts`, `overallStatus()` in
  `src/server/health.ts`), so the documented rollback (README → redeploy the previous SHA) fails. Make "ahead" →
  `degraded` (200), keep "behind" → 503; fix the comment in `src/app/api/health/route.ts`; in `deploy/deploy.sh`,
  when the gate fails, start the previous `deployed-sha` again and exit non-zero. Unit test for `overallStatus()`.
  *Done when* staging deploys a commit with a migration, then the commit before it, and the second deploy passes
  the gate and serves. *Done (issue 287): proven by unit tests (ahead → `degraded` 200, behind / unreadable → 503) and a dry run of the `deploy.sh` fallback with stubbed `docker` and `curl`; the fallback on staging is tested after the merge, and the "Done when" itself waits for the next migration, because both commits must contain this fix.*
- [x] **MR-A6** (A · 0.5h · Medium) **One switch for card payment, not a screen-only constant.** Card checkout is on
  since D10-A3, so the server and the screen already agree; the leftover is the constant
  `CARD_CHECKOUT_ENABLED = true` in `src/lib/checkout/selection.ts` (read by `src/app/buyer/checkout/page.tsx` and
  `selection.test.ts`). Delete it and the `cardEnabled` prop path, and update the comment on modes in
  `src/lib/schemas/checkout.ts`. *Done when* `grep CARD_CHECKOUT_ENABLED` finds nothing and checkout is unchanged. *Done (issue 288): the constant, the `cardEnabled` prop through page, screen and `ModeOptions`, and the card-off paths it alone kept alive (`forcedDirectParam` with its `?direct=` rewrite, the `card_unavailable` group state, the switched-off card option) are gone, with their three "card not available yet" texts; the card-off tests went too, and two `orderDraftOf` tests keep a group out by its stock instead. Stale "card checkout is off" comments fixed in the checkout contract and the two `/dev/orders` pages.*
- [x] **MR-C1** (B · 3–4h · Medium) **Stricter TypeScript.** `tsconfig.json`: `target` ES2017 → ES2022; add
  `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`
  (if it is too noisy — the review counts ~45 `!` in `create-order.ts` alone — land the others first and this one in
  its own PR). Type-aware ESLint for `src` with `@typescript-eslint/switch-exhaustiveness-check` and
  `@typescript-eslint/no-floating-promises`. Existing `BigInt(0)` calls stay (no mass rewrite). Check `pnpm build`
  and `pnpm build:entries` too. *Done when* `pnpm typecheck` passes and a missing `switch` case fails `pnpm lint`. *Done (issue 284): all four flags and ES2022 in one PR — only `noUncheckedIndexedAccess` found anything (11 places, 8 of them in tests), fixed with real checks; `switch-exhaustiveness-check` counts a `default` as handled (`considerDefaultExhaustiveForUnions`), so only a switch without one fails; `no-floating-promises` found nothing. Lint ~42 s → ~71 s.*
- [x] **MR-F1** (B · 0.5h · Medium) **commitlint knows our scopes and wants a reference.** `commitlint.config.mjs`
  extends only `config-conventional`. Add a fixed `scope-enum` (the scopes in `git log` today, merged where two mean
  the same: `invoice`/`invoices`, `spec`/`specification`, `form`/`forms`, `csv`/`csv-import`/`import`) and require a
  `Refs <ID>` footer (a TASKS ID, an MR- ID or `issue N`) — the form both members already use; `chore(deps)` exempt.
  We keep writing `issue N`, not `#N`, in commit messages (team rule). Tell Member A before merging (it affects his
  commits). *Done when* commitlint rejects a commit with an unknown scope or without `Refs`. *Done (issue 289): 58 scopes + `claude`, the four synonym groups merged; the local rule `refs-footer` wants a line starting `Refs ` with something after it; tested in `tools/commitlint-config.test.ts`; `CLAUDE.md` → Git and process says the rule.*
- [x] **MR-G2** (B · 2h · Medium) **Slim `CLAUDE.md` and a `.claude/` setup.** `CLAUDE.md` (170 lines) under 100:
  the detail moves into rule files loaded by path (domain, database, jobs and integrations, UI, ops), following the
  review's starter files. `.claude/settings.json`: deny force push, push to `main`, `drizzle-kit push`,
  `docker compose … down -v`, reading `.env*`; a PostToolUse hook that runs ESLint on an edited `.ts` / `.tsx`.
  Agree the split with Member A first — both members' Claude sessions read these files. *Done when* `CLAUDE.md` is
  under 100 lines, no rule was lost, and editing a `.tsx` runs ESLint automatically. *Done (issue 296): `CLAUDE.md` 173 → 99 lines; every rule keeps its number and a one-line summary there, the full text moved word for word (checked by a script: no line lost) into `.claude/rules/` — `domain`, `database`, `jobs-and-integrations`, `ui`, `ops`, `testing`, `layout`, `commands` — and the open questions into `docs/open-questions.md`. `.claude/settings.json` also blocks `--no-verify`; the server `.env` files are listed by name (deny rules cannot except `.env.example`). The hook is `.claude/hooks/post-edit.mjs`. Started without the agreement (Marko, 07.12): Member A reviews the split in the PR.*
- [x] **MR-G3** (B · 2h · Low) **Recipes as skills.** Adding an action touches five places (Zod schema, domain
  function, `PERMISSIONS` + matrix row, Server Action, tests): a `/new-action` skill for it, and a `domain-reviewer`
  agent for a second read (authorization, `tx` use, rounding, failure paths, tests). *Done when*
  `/new-action cart.example` produces all five pieces with green tests (the example is then discarded). *Done (issue 298): `.claude/skills/new-action/SKILL.md` and `.claude/agents/domain-reviewer.md`. Proven by a fresh agent that had only the recipe: `cart.example` (empty the cart) got all five pieces — schema, matrix + `PERMISSIONS` rows, domain function, Server Action, an integration test (6 cases) and an authz-matrix case — with typecheck, lint, `policy-matrix.test.ts` (71) and the two integration files (64) green; then the reviewer read it (no blocker, 5 nits). Both runs' notes went back into the two files (existing vs new area, input-less actions, which mutation proves something, Prettier, the real transition function names, what the reviewer may run). The example was discarded.*

*Phase 1: A ≈ 4h, B ≈ 8h.*

## Phase 2 — safe Wave 2 items (Thu 10.12 – Fri 11.12, before the G4 freeze)

- [x] **MR-D2** (B · 3h · Medium) **Sorting a buyer will notice.** With search text, "price ascending" only sorts
  inside relevance groups; strings sort by byte, so Č, Ć, Š, Ž come after Z
  (`tests/integration/search-products.test.ts` expects „Čaša" last); "GO-1007" returns every "GO-" product. Set the
  ranking rules with `sort` right after `words` (`src/server/search/document.ts`); a sortable `name_sort` field with
  accents folded (č → c, đ → dj) instead of `name`; an SKU-like query → exact SKU filter (or `matchingStrategy: "all"`).
  After deploy every environment needs one reindex (the nightly job also does it). *Done when* tests with search
  text cover price and name sorting, „Čaša" sorts between „Bar" and „Frižider", and "GO-1007" finds only that product. *Done (issue 300): ranking rules `words, sort, typo, proximity, attribute, exactness`; a code-like query (`looksLikeSku`: SKU characters, a letter and a digit) asks for exactly that SKU (`sku` became filterable) and, when none is equal, searches again with `matchingStrategy: "all"`. **No `name_sort`:** the name sort already put „Čaša" between „Bar" and „Frižider" — Meilisearch compares the normalised value; the review read the old test's comment, not its expectation. Proven with search text (price both ways, name, „Čaša") and with SKU queries (exact, lower case, a SKU that starts the same, a partial code, a missing code); each of the three fixes broken on purpose fails a test. **No reindex needed:** the documents do not change, and the worker applies the new settings when it starts.*
- [x] **MR-B4** (B · 2h · Medium) **Contracts get one `transition()` like sub-orders.** The sub-order machine is
  already a pure table (`src/lib/orders/sub-order-machine.ts`, D12) and the two payment-status implementations are
  proven equal (`tests/integration/money-agreement.test.ts`). Left: contracts change state inline in
  `src/server/domain/agreements.ts`, guarded by the trigger `app.supplier_agreements_guard`. Move them onto a pure
  table (from, event, role) → to with a test for every legal and illegal pair; the trigger stays as the second layer.
  *Done when* every contract state change goes through that one function and its tests cover every pair. *Done (issue 302): the table is `src/lib/agreements/agreement-machine.ts` (`nextAgreementStatus`, from × event × side → to, like the sub-order machine); accept, reject and end all go through `transitionAgreement` in `agreements.ts`, which writes the status the table answers. The table knows the side only: that ending needs an owner stays with policy.can (403 first). A request is an insert, not a change, so it is not in the table. The unit test tries all 36 pairs (4 legal); the trigger and the integration tests are unchanged and green; breaking the table or skipping its answer fails a test.*
- [x] **MR-B2** (B · 2h · Medium) **Client code cannot pull in server code.** `import "server-only"` in the entry
  files of `src/server/db`, `src/server/storage`, `src/server/search`; an ESLint rule that a Client Component imports
  only types from `@/server/*` (Server Actions excepted). Fix what it finds (e.g. `src/lib/checkout/selection.ts`
  imports `sumAmounts` from `server/domain/money` into a client screen; `IMAGE_WIDTHS`). Renaming the colliding
  names (`load-page.ts`, `actor.ts`, `CATEGORY_PARAM`) is left out. Tell Member A — his client files may move an import.
  *Done when* a value import from `src/server` in a Client Component fails `pnpm lint`. *Done (issue 293), another way than written above (decided 07.12): two local ESLint rules in `eslint-local-rules.mjs` — a `"use client"` file imports only Server Actions and types from `@/server`; `src/lib` the same, except five pure modules (`money`, `errors`, `attributes`, `product-status`, `storage/keys`), which may import only zod, `@/lib/*` and each other. **No `server-only`** in the db / storage / search entry files: it throws outside Next.js, where the worker, migrate, seed and Vitest run. Nothing moved to `src/shared`; today's code broke neither rule, so `selection.ts` keeps its `sumAmounts` import.*
- [x] **MR-D3** (B · 0.5h · Low) **Close the index-sync gaps.** Mostly done: the reindex re-checks stale documents
  through `syncProducts` (#267) and category activity is part of visibility (D14-A3 writes). Verify both with a test
  if one is missing; there is no supplier suspend service in the MVP, so nothing calls the supplier sync — say so in
  README → Known limitations. *Done when* deactivating a category removes its products within one job run, and the
  limitation is written down. *Done (issue 304), another way than written above (decided 08.12): **category activity is NOT part of visibility** — decided 05.12 (D14-A3, README → Known limitations): a deactivated category leaves the tree, the pickers and the filter, its products stay visible and orderable. So the new test in `search-sync.test.ts` proves the opposite of the line above: after a deactivation the category job re-syncs every product below it and they stay in the index (a sync that hid them fails it). The reindex re-checking stale documents was already tested (`search-index.test.ts`: a reindex removes a document that is no longer visible; `pruneIndex` asks Postgres first). README now says that there is no supplier suspend / reinstate service, so a status changed in the database reaches the index at the nightly reindex.*
- [x] **MR-B5** (A · 3h · Low) **One form-submit helper instead of thirteen copies.** `useActionForm(action, form,
  { onSuccess, fieldMap })` + `classifyActionResult()`; export the error-code union and switch on it exhaustively
  (with MR-C1's lint rule). Migrate the forms the review lists (`location-form.tsx`, `company-profile.tsx`,
  `decide-dialog.tsx`, `request-agreement.tsx`, `checkout-screen.tsx`, the `lib/*/errors.ts` /
  `form-errors.ts` maps). *Done when* a new form needs no copied handler and an unknown error code is a type error.
  *Done (issue 308): `classifyActionResult()` → `useActionSubmit()` → `useActionForm()`, logic in
  `src/lib/actions/submit.ts`. Left for later: the forms and callers outside the review's list still copy the handler
  (`register-form`, `company-form`, `product-form`, create-supplier, the archive-location / category-name /
  cancel-sub-order dialogs, the ledger dialogs, row and button callers) and their `mapX(result)` wrappers stay.*
- [x] **MR-E1** (A · 2h · Medium) **Staging cannot deploy production; web cannot change the index.** One SSH deploy
  key per environment, each forced to its own command (`deploy/deploy.sh staging|production`), each stored in its
  GitHub Environment; a narrower Tailscale identity if possible. Meilisearch: a search-only key for web, a scoped key
  for the worker (documents + settings), the master key only on the Meilisearch container
  (`deploy/compose.yml`, `deploy/env.*.example`, README). *Done when* the staging key cannot deploy production and
  the web container's key cannot change index settings. *Done (issue 309): `deploy.sh --only <env>` from each key's
  `authorized_keys` line (the workflow did not change — each Environment already reads its own `DEPLOY_SSH_KEY`);
  the worker key also needs `tasks.get` and `indexes.create`; `tests/integration/search-keys.test.ts` proves both
  keys. A narrower Tailscale identity is not done — both jobs need the same server and port (README → Known
  limitations). The keys are created by hand, again after a `staging-reset` (README → Meilisearch keys).*

*Phase 2: A ≈ 5h, B ≈ 7.5h.*

## Not now (stay as they are)

MR-B1 (feature folders), MR-B3 (`*.service.ts` rule), MR-C2 (branded types, typed snapshots), MR-E2 (off-machine
backups), MR-E3 (separate web / worker images), MR-E4 (`ops/` tree), MR-F2 (GitHub board instead of `TASKS.md`),
MR-F3 (one home per fact in the docs), MR-F4 (task IDs in comments). Too large or too risky before the demo;
whatever of them matters for the presentation goes into README → Known limitations at D20-AB1.
