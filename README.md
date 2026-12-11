# HoReCa B2B Marketplace

> One place where hotels, restaurants and cafés buy equipment and supplies directly from manufacturers and distributors.
> AI-DEV 2026 practical phase · @BogdanD3 & @MarkoBojich · DevelopersLab · Coinis

**Status:** 🚧 in development · **Production:** https://horeca.bogdandelic.online · **Staging:** https://staging.horeca.bogdandelic.online (basic auth) · **Repo:** github.com/horeca-ai-dev/horeca-marketplace · **Spec:** [`docs/specification/`](docs/specification/)

## What it does
Suppliers are companies **onboarded by the platform admin** (public registration is for **buyers only**). They list products manually or via CSV import with a validation report; **stock comes only from each supplier's API** (mocked) and is shown as a badge. Buyers — companies, not individuals — search one structured catalogue (category-specific attributes, filters, typo- and diacritics-tolerant search) and check out **once** for products from **several suppliers**, choosing a **purchase mode per supplier group**:

| Mode | When | Payment | Commission |
|---|---|---|---|
| **Direct** | Active contract with that supplier | Buyer and supplier invoice and pay each other outside the platform | Charged to the supplier per sub-order; the admin records its payment |
| **Platform (card)** | Always | Buyer pays the platform by card through a **mock gateway**; the platform issues the pro-forma and pays the supplier later | Kept from the payout (gross − commission) |
| **Request a contract** | No active contract | Not a purchase: the supplier accepts or rejects; an active contract enables direct mode | — |

The platform splits the checkout into **per-supplier sub-orders** with independent statuses and modes, computes the **platform commission**, records what each supplier is owed (or owes) in an **append-only ledger**, and issues **one pro-forma invoice PDF for the platform part** of an order. A platform admin creates suppliers, manages categories and commission, records supplier payouts and commission payments, and sees commission per supplier. The UI, e-mails and invoices are in **Montenegrin**.

**No real money flows.** Card payments go to a mock gateway with test cards only; money owed is recorded in an internal ledger. Decision record: [`docs/decisions/012-purchase-modes-payments-stock.md`](docs/decisions/012-purchase-modes-payments-stock.md).

### Feature checklist
**MVP**
- [ ] Organizations: buyer, supplier, platform admin · owner/member roles · one user in several organizations (org switcher)
- [ ] Buyer-only registration · admin "Create supplier" (set-password link) · tenant isolation (tested)
- [ ] Category tree with category-specific attributes · product CRUD · images
- [ ] Supplier CSV import with validation report
- [ ] Catalogue behind login · search (Meilisearch) + filters (category, price, supplier, attributes) · stock badge from the supplier API
- [ ] Multi-supplier cart with a purchase mode per supplier group · checkout · order splitting into sub-orders · sub-order lifecycle
- [ ] Contracts: request → accept / reject → end
- [ ] Card payment via a `PaymentProvider` + mock gateway (signed callbacks, expiry, refunds on cancellation)
- [ ] Sub-orders submitted to the supplier API (stock decremented, lines may be rejected)
- [ ] Commission in both modes · per-supplier ledger and balance · pro-forma invoice PDF (platform part) · admin overview
- [ ] Recording supplier payouts, adjustments and commission payments
- [ ] E-mail (Mailpit inbox): order, contract and payment notifications · password and set-password links
- [ ] Montenegrin UI, e-mails and invoice (`next-intl`)

**Stretch (after the MVP gate — the brief's stretch goals, in this order; see `TASKS.md`)**
Realistically 1–2 of them:
- [ ] S3 AI attribute normalisation
- [ ] S4 AI natural-language search
- [ ] S1 Volume pricing tiers · buyer-specific prices
- [ ] S5 Request for quote (RFQ)

*Only if time:* S2 product compare · S7 member invitations by e-mail · English UI

## Tech stack
| Layer | Choice | Why |
|---|---|---|
| Architecture | Next.js full-stack monolith (TypeScript), framework-free domain layer | One language and codebase both members can explain; shared types end to end |
| Database | PostgreSQL | Relational integrity for orders and ledger; JSONB attributes; `ltree`; RLS |
| ORM | Drizzle | SQL-shaped, type-safe; clean JSONB, locking and raw SQL |
| Search | Meilisearch behind `searchProducts()` | Typo and diacritics tolerance ("frizider" → "frižider") |
| Auth | Better Auth + organization plugin | Self-hosted; companies with members map onto organizations |
| Validation | Zod | One schema for forms, actions and CSV rows |
| i18n | next-intl | Montenegrin (Latin) UI, e-mails, invoice and error messages from day one |
| UI → server | Server Components (reads) + Server Actions via next-safe-action (writes) | No API layer to maintain; typed end to end |
| UI | shadcn/ui + Tailwind, TanStack Table, React Hook Form | Owned components, data-dense dashboards, fast forms |
| Jobs | pg-boss (queue inside PostgreSQL) | Jobs are enqueued in the same transaction as the data, so none are lost; no Redis to run |
| Files | S3-compatible object storage: self-hosted **Garage**, one per environment, behind one storage module (S3 API only) + sharp (decision 013) | Standard object storage from the start; product images in 3 WebP sizes served with `srcset` through our media route; invoice PDFs; no external account; moving to R2 / B2 / AWS S3 later = configuration only |
| PDF | Playwright HTML → PDF, in the worker | Print-quality invoices from React/Tailwind templates |
| E-mail | React Email templates · SMTP to Mailpit in every environment | The brief needs no real e-mail; demo e-mails are shown in the Mailpit inbox; a real provider = one env variable later |
| Tests | Vitest · Testcontainers · fast-check · Playwright · `psql` | Real Postgres/Meilisearch; RLS SQL tests; property tests for money; E2E on staging |
| Mocks | `mock-services` — card gateway + supplier stock API, the **fourth entry point** of the image (web, worker, migrate, mock-services) | Realistic payment and stock flows with no external accounts; behaviours (declined card, API down, out of stock) can be demoed |
| Ops | Docker Compose · GitHub Actions · GHCR · Tailscale · Nginx · pino | Build once, promote the same image |
| Versions | Node.js 26 LTS · PostgreSQL 16 · Next.js 16.4 · Meilisearch 1.56 · Garage 2.5 | Exact versions pinned; upgrades ≥ 2 weeks old except security releases |

## Architecture
```mermaid
flowchart LR
  U[Browser<br/>buyer · supplier · admin] -->|HTTPS| PX[Public proxy<br/>TLS · certbot]
  PX -->|Tailscale| NG[Nginx<br/>basic auth on staging]
  NG -->|127.0.0.1| WEB
  subgraph APP[Docker Compose project per environment]
    WEB["Next.js web<br/>Server Components · Server Actions<br/>route handlers (uploads, CSV downloads, media, PDF, health, payment callback)"]
    WEB --> DOM["Domain layer (framework-free)<br/>policy · money · state machines · services"]
    WRK["Worker (pg-boss)<br/>email · search sync · PDF · image sizes · CSV<br/>payment events · stock sync · supplier submission"] --> DOM
    DOM --> PG[(PostgreSQL<br/>data · RLS · job queue)]
    PG -->|jobs| WRK
    DOM -->|searchProducts| MS[(Meilisearch)]
    WRK --> MS
    WEB -->|S3 API| MV[(Garage — S3, internal only<br/>images · invoice PDFs)]
    WRK -->|S3 API| MV
    WRK -->|SMTP| MAIL[Mailpit]
    MOCK["mock-services<br/>card gateway (/gateway/) · supplier stock API"]
    WEB -->|createPayment · stock check<br/>2–3 s timeout| MOCK
    MOCK -->|signed callback| WEB
    WRK -->|status query · stock · submit order| MOCK
  end
```
The buyer reaches the gateway's hosted card page through the same proxies (`/gateway/pay/{id}` → `mock-services`; nothing else of it is public). More diagrams: [`docs/diagrams/`](docs/diagrams/) (not yet updated for decision 012).

## ⚠️ Environment variables: build once, run anywhere

We build ONE Docker image per commit and promote that same image from staging to production. It is never rebuilt.

Next.js replaces every `process.env.NEXT_PUBLIC_*` reference with its literal value AT BUILD TIME. That value is frozen into the JavaScript bundle. Changing `/opt/horeca/production/.env` on the server does NOT change it.

Consequence: any environment-specific value in a `NEXT_PUBLIC_*` variable (API URL, app URL, Meilisearch key, bucket URL…) would ship with staging's value into production — silently.

### Rules
1. NO environment-specific values in `NEXT_PUBLIC_*`. Only values that are identical in every environment (e.g. app name) may use it.
2. All config is read at RUNTIME on the server via `src/env.ts` / `src/env.core.ts` (Zod-validated). Never read `process.env` directly elsewhere.
3. If the browser needs a config value, a Server Component passes it down as a prop, or a route handler returns it.
4. Secrets are server-only. `src/env.ts` imports `server-only`, so importing it from a Client Component fails the build. It re-exports `src/env.core.ts`, which has no `server-only` so that plain Node (worker, migrate, drizzle-kit, Vitest) can load it; ESLint keeps `src/app` and `src/components` on `src/env.ts`.

### Enforcement
- ESLint `no-restricted-properties`: bans `process.env` outside `src/env.core.ts`.
- ESLint/CI check: bans `NEXT_PUBLIC_` except an explicit allowlist.
- `assertEnv("web" | "worker" | "migrate" | "seed" | "mock-services")` validates every variable an entry point needs at startup (web: `src/instrumentation.ts`) — the container refuses to boot with a missing or malformed variable and lists all problems at once (names only, never values), so the health check fails before traffic is switched. `SKIP_ENV_VALIDATION=1` (Docker build stage) and `next build` skip it.

## Getting started
**Prerequisites:** Node.js 26 (`.nvmrc`), pnpm (the version pinned in `package.json` → `packageManager`), Docker + Docker Compose, Git.
```bash
git clone <repo-url> && cd horeca-marketplace
cp .env.example .env           # fill values; never commit .env
pnpm install                   # also installs Git hooks (Husky)
docker compose -f docker-compose.dev.yml up -d   # Postgres (+ init script with the 3 logins), Meilisearch, Mailpit, Garage
scripts/garage-setup.sh        # once: bucket + S3 key for .env — see "Local S3 (Garage)" below
pnpm db:migrate
pnpm db:seed
pnpm dev                       # http://localhost:3000
pnpm worker:dev                # second terminal
pnpm mock:dev                  # third terminal: mock-services (supplier stock API) → http://127.0.0.1:4010
```
Local mail: Mailpit UI at `http://localhost:8025`. Local media files: the Garage bucket `horeca-media` (S3 API at `http://127.0.0.1:3900`). **The web app and the worker refuse to start without the `S3_*` variables**: after `scripts/garage-setup.sh` paste the `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` pair it prints into your local `.env` (it is shown only once; `docker compose exec garage /garage key info --show-secret horeca-app` shows it again).*

**Database logins:** on first start, `deploy/postgres/init/01-roles.sh` creates `horeca_owner` (owns the `horeca` database, runs migrations), `horeca_app` and `horeca_worker` from the `POSTGRES_*_PASSWORD` values in `.env`. The script runs **only on an empty data volume**. If you change those passwords, or want a clean database, reset the volumes with `docker compose -f docker-compose.dev.yml down -v`, which deletes all local data. All ports are bound to `127.0.0.1`.

### Local mock-services (supplier stock API)
`mock-services` plays the systems **outside** our platform ([decision 012 §6–§8](docs/decisions/012-purchase-modes-payments-stock.md)): the suppliers' stock systems and the card gateway (`/gateway/`: payments, refunds, the hosted card page, the admin replay). It never reads our database; its state is **in memory**, loaded on start from `src/server/db/seed/stock-data.ts`, and **reset by every restart** (so by every deploy).

```bash
pnpm mock:dev                  # the normal way, on every OS → http://127.0.0.1:4010 (restarts on file changes)
```
Optional, Linux / macOS: the bundled entry in a container, as on the server — `pnpm build:entries && docker compose -f docker-compose.dev.yml --profile mock up -d mock-services`. It is behind a Compose profile, so a plain `up -d` never starts it. **Windows:** use `pnpm mock:dev` — the container mounts `node_modules`, and pnpm's links may not resolve through a Windows bind mount. Never run both: they share port 4010.

| Request | Answer |
|---|---|
| `GET /health` | `200 {"status":"ok"}` — no key (container healthcheck) |
| `GET /suppliers/{code}/stock?skus=a,b,c` | `200 [{ sku, available, updatedAt }]` (1–200 SKUs) |
| `POST /suppliers/{code}/orders` with `{ subOrderId, lines: [{ sku, qty }] }` | `200 { subOrderId, status: "accepted" \| "rejected", lines: [{ sku, qty, status: "ok" \| "rejected", reason?, available? }] }` |

- **`{code}` is the supplier's external code = its organization slug** (`demo-supplier-a`, `demo-supplier-b`, `demo-supplier-c`, `demo-supplier-d`, `demo-supplier-e`, `demo-supplier-f`, `demo-supplier-g`, `demo-multi-supplier`). Organization ids are random per database, so an external system cannot know them; the slug is the same everywhere.
- **Key:** `Authorization: Bearer $SUPPLIER_API_KEY` on every `/suppliers/…` request (compared in constant time); otherwise `401`.
- **Orders are all-or-nothing and idempotent by `subOrderId`** (per supplier): one line with too little stock rejects the whole order (reason `insufficient_stock` per line) and nothing is decremented; repeating the same request returns the same answer without a second decrement; the same `subOrderId` with different lines is `409`. A **rejection is `200`** (the supplier's business answer) — non-2xx means "no answer": `401`, `409`, `422` invalid input, `503` supplier down.
- **Unknown SKUs / suppliers** (a product created by hand or by CSV import, a supplier created by the admin) answer `MOCK_DEFAULT_STOCK` (100), so they can be ordered.
- **Behaviours** per supplier through `MOCK_SUPPLIER_BEHAVIOUR` (JSON in single quotes in `.env`; restart to apply): `{"mode":"down"}` → `503` on everything for that supplier · `{"mode":"out_of_stock","skus":["HT-3001"]}` → those SKUs are 0 · not listed → normal.

```bash
curl -s -H "Authorization: Bearer $SUPPLIER_API_KEY" "http://127.0.0.1:4010/suppliers/demo-supplier-a/stock?skus=GO-1001,GO-1006"
curl -s -H "Authorization: Bearer $SUPPLIER_API_KEY" -H "Content-Type: application/json" \
  -d '{"subOrderId":"test-1","lines":[{"sku":"GO-1001","qty":1}]}' http://127.0.0.1:4010/suppliers/demo-supplier-a/orders
```

### Mock card gateway: test cards and outcomes
The gateway's outcome contract (D15-A2; in code: the header of `src/mock-services/gateway-types.ts`). The hosted page lists the same cards; spaces and dashes in a number are ignored, every other number is refused ("Ovaj broj nije test kartica"). **Nothing here is real money.**

| Test card | What the hosted page does | Final `status` / `failureCode` (`GET /gateway/payments/{id}`) | Signed event | Return URL: `returnUrl` + |
|---|---|---|---|---|
| `4242 4242 4242 4242` — success | redirects (303) at once | `succeeded` / `null` | `payment.succeeded` | `?payment={id}&status=succeeded` |
| `4000 0000 0000 0002` — declined | redirects at once | `declined` / `card_declined` | `payment.failed` | `?payment={id}&status=declined` |
| `4000 0000 0000 3220` — 3-D Secure | shows the challenge „Potvrda banke (3-D Secure)“ with two buttons; redirects after the choice | „Potvrdite plaćanje“: `succeeded` / `null` · „Odbijte potvrdu“: `declined` / `authentication_failed` | `payment.succeeded` or `payment.failed`, only after the choice | `…&status=succeeded` or `…&status=declined&reason=authentication_failed` |
| `4000 0000 0000 9995` — insufficient funds | redirects at once | `declined` / `insufficient_funds` | `payment.failed` | `…&status=declined&reason=insufficient_funds` |
| `4000 0000 0000 0119` — processing error | redirects at once | `declined` / `processing_error` | `payment.failed` | `…&status=declined&reason=processing_error` |
| `4000 0000 0000 0044` — timeout | redirects at once, **without a result** | for 10 s `requires_card` (`step: "processing"`), then `declined` / `timeout` | `payment.failed`, 10 s after the card was entered | `…&status=processing` |

- **`status` has three values** — `requires_card`, `succeeded`, `declined` — and gets no more (our gateway client refuses a value it does not know). Since D15-A2 a payment also has **`failureCode`** (`null` unless declined: `card_declined` · `insufficient_funds` · `authentication_failed` · `processing_error` · `timeout`) and **`step`** (what a `requires_card` payment waits for: `card` · `three_d_secure` · `processing`; `null` once final). `failureCode` is also in the event's `data`. Both are additive: the first two cards redirect and report exactly as before D15-A2.
- **The return URL is an unsigned hint.** `status` there is `succeeded`, `declined` or `processing`; `reason` appears only for the four failures added by D15-A2 (a plain declined card has none). The truth is the gateway's payment, which the worker asks for when the signed event arrives.
- **3-D Secure:** the card form answers 303 to the same `/gateway/pay/{id}`, which now shows the challenge (no event yet; the API says `requires_card`, `step: "three_d_secure"`). The choice is a form post to the same path (`challenge=approve|fail`), so Nginx publishes nothing new. An abandoned challenge stays open: the link shows it again, and our platform's 30-minute expiry ends the order's card part.
- **Timeout:** nothing hangs — the buyer is back in our app at once and the result arrives later, as with a bank that answers late. The wait is a constant, `PROCESSING_TIMEOUT_MS` = 10 s (`gateway-service.ts`; no environment variable), run by an in-memory timer. Meanwhile `/gateway/pay/{id}` shows „Obrada plaćanja je u toku“ and reloads itself every 3 s; afterwards it shows the completed page, whose link back carries `status=declined&reason=timeout`.
- A payment is completed **once**: a second card, a second challenge choice or a reload repeats the same redirect and sends no second event.
- **The hosted page itself (D17-A3)** is the page of a fictional provider, „Komovi Pay" (`gateway-page.ts`). The form shows name, card number, expiry and CVC, but **only the card number is sent** (the other three inputs have no `name`; they are checked in the browser and go nowhere), and the server decides on the number alone, as before. One inline script (`gateway-page-script.ts`: formatting, inline errors, a check against the six numbers above before sending, the sending state, the „Popunite" buttons) is allowed by its **hash** in the page's Content-Security-Policy — on the card form only, never `'unsafe-inline'`; without JavaScript the page is a plain form and still pays. „Nazad na prodavnicu" is a link to the bare `returnUrl`: nothing changes at the gateway, and our return page shows the order as unpaid with „Platite".
- **What our app does with them (D16-B1, [ADR 015](docs/decisions/015-payment-failure-code.md)):** the worker acts on the gateway's payment, never on the return URL. Declined for any reason → our attempt is `failed` **with the gateway's reason** in `payments.failure_code` (the same five codes; `null` when the gateway gave none we know), and the buyer can press „Platite ponovo“, which starts a new attempt. While a 3-D Secure challenge is open or the timeout card waits, the gateway still says `requires_card`: nothing is booked, and „Platite ponovo“ leads back to the **same** payment (the challenge again, or „Obrada plaćanja je u toku“) — never a second one. An approved challenge is booked like the success card. A challenge left open is ended by the 30-minute payment expiry like any unpaid card part. The screens read the reason as `failureCode` of `getOrderPayments` (D16-A1).

### Local S3 (Garage)
Media (product images, invoice PDFs) lives in S3-compatible object storage — a single-node **Garage** container ([decision 013](docs/decisions/013-s3-compatible-storage-garage.md)). The app talks to it only through the S3 API in `src/server/storage`; only the S3 port `127.0.0.1:3900` is published (RPC and admin API stay inside the Compose network).
1. In `.env`: `GARAGE_RPC_SECRET=$(openssl rand -hex 32)` (64 hex characters — Garage refuses to start otherwise) and any `GARAGE_ADMIN_TOKEN`.
2. `docker compose -f docker-compose.dev.yml up -d garage` — it shows **unhealthy until step 3** (no layout yet).
3. `scripts/garage-setup.sh` — applies the single-node layout, creates the bucket `horeca-media` and the key `horeca-app` with read/write on it, and prints `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` **once**: paste both into `.env`. Safe to run again (it skips what exists and never prints the secret again; to see it: `docker compose -f docker-compose.dev.yml exec garage /garage key info --show-secret horeca-app`).
4. Check: `docker compose -f docker-compose.dev.yml exec garage /garage health` → `HEALTHY`.

Config: `deploy/garage/garage.toml` (no secrets — Garage reads `GARAGE_RPC_SECRET` / `GARAGE_ADMIN_TOKEN` from the container environment). `docker compose … down -v` also deletes the bucket and its key — run the setup script again and update `.env`.

### Environment (`.env.example`)
| Variable | Purpose |
|---|---|
| `APP_URL` | Public base URL of this environment |
| `POSTGRES_PASSWORD` | The Postgres image's superuser — used only by the init script on an empty data directory |
| `POSTGRES_OWNER_PASSWORD`, `POSTGRES_APP_PASSWORD`, `POSTGRES_WORKER_PASSWORD` | Used by the Postgres init script to create the three logins |
| `DATABASE_URL` | App login `horeca_app` (web, and worker jobs acting for a user) — not owner, so RLS applies |
| `DATABASE_WORKER_URL` | Worker login `horeca_worker` — **worker container only**; system context for jobs acting for no user |
| `DATABASE_MIGRATE_URL` | Owner login `horeca_owner` — migrate container only |
| `MEILI_HOST`, `MEILI_API_KEY` | Meilisearch (server-side only, never sent to the browser). Locally the key is the master key; on the servers `deploy/compose.yml` passes web a search-only key and the worker an index-writing key under this name (Deployment → Meilisearch keys) |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Better Auth |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_FORCE_PATH_STYLE` | **Web and worker only** (not migrate). Media storage (product images, invoice PDFs) via the S3 API — Garage locally (`http://127.0.0.1:3900`, region `garage`, bucket `horeca-media`, path-style `true`); on the server the internal Garage service |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | The app's key (read/write on that one bucket only), printed once by `scripts/garage-setup.sh` |
| `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN` | Garage's own secrets, read by the Garage container only (RPC secret: `openssl rand -hex 32`) |
| `EMAIL_FROM`, `SMTP_URL` | SMTP to Mailpit in every environment |
| `REGISTRATION_OPEN` | `true` / `false` — close registration on production if needed |
| `SEED_DEMO_PASSWORD` | Password for seeded demo accounts; required on production (never the README password) |
| `SEED_SCRAPED_DIR` | Seed only, optional (D13-A3): directory of the scraper's output (`.seed-private/scraped` locally, `/seed-private/scraped` in the seed container). Unset = only the generated demo products; set = the scraped ones too, and the seed stops if the directory cannot be read. Local and staging also need its `images/` folder (issue 313); **production refuses to run while `images/` is there** |
| `SEED_IMAGES_DIR` | Seed only, optional (issue 313): product images by SKU (`<SKU>.jpg` / `.png` / `.webp`, e.g. `.seed-private/images/GO-1001.jpg`; never committed). A seed product with a file here gets it instead of the dummy image; the seed stops if the directory cannot be read. The files are shop photos and CC BY / BY-SA photos from Wikimedia Commons (`tools/scraper/sku-images-cli.ts`): **production refuses to run while it is set** |
| `PAYMENT_GATEWAY_URL` | Base URL of the mock gateway (`mock-services`) as seen from web and worker |
| `PAYMENT_GATEWAY_API_KEY` | API key our app sends to the gateway |
| `PAYMENT_WEBHOOK_SECRET` | HMAC-SHA256 secret for verifying payment callbacks (shared with `mock-services`; different per environment) |
| `PAYMENT_CALLBACK_URL` | **web only**, optional. Where the gateway POSTs its signed events. Unset = `APP_URL` + `/api/payments/callback` (right locally); on the server `http://web:3000/api/payments/callback`, because the public staging URL is behind basic auth |
| `SUPPLIER_API_URL` | Base URL of the supplier stock API (`mock-services`) as seen from web and worker: `http://127.0.0.1:4010` locally, `http://mock-services:4010` on the server. The supplier's **external code** (= its organization slug, e.g. `demo-supplier-a`) is in the path |
| `SUPPLIER_API_KEY` | API key our app sends to the supplier stock API (`Authorization: Bearer …`); `mock-services` checks the same value. Different per environment |
| `MOCK_GATEWAY_PUBLIC_URL` | **`mock-services` only.** Where the buyer's browser reaches the gateway (the hosted card page links); default `http://127.0.0.1:4010`, on the server `APP_URL` (compose.yml), because Nginx serves `/gateway/` on our own domain |
| `MOCK_GATEWAY_ADMIN_USER`, `MOCK_GATEWAY_ADMIN_PASSWORD` | **`mock-services` only**, optional. Basic auth of `/gateway/admin` ("replay last callback"). Both unset = the admin is closed (404); only one set = mock-services refuses to start; password 12+ characters |
| `MOCK_SUPPLIER_BEHAVIOUR`, `MOCK_DEFAULT_STOCK` | **`mock-services` only**, optional. Behaviour per supplier as JSON (`normal` · `down` · `out_of_stock`) and the quantity of a SKU outside the seed data (default 100) — see "Local mock-services" |
| `MOCK_SERVICES_HOST`, `MOCK_SERVICES_PORT` | **`mock-services` only.** Defaults `127.0.0.1` / `4010`; the containers set `0.0.0.0` (never set them in `.env`) |
| `AI_ENABLED` | `false` by default; `true` only for testing and the demo (stretch S3/S4) |
| `APP_ENV` | `local` / `staging` / `production` — staging banner (runtime, never `NEXT_PUBLIC_*`) |
| `LOG_LEVEL` | pino log level (`fatal` … `trace`). Logs are JSON lines on stdout in every environment — in `src/server/logger.ts` use `getLogger("component")` and log errors as `{ err }` (secrets are redacted, query parameter values never appear). Readable locally: `… \| pnpm dlx pino-pretty` |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | AI features (stretch), server-side only. Model: `claude-opus-5-5` (a model without a price in `src/server/ai/pricing.ts` is refused) |
| `GROQ_API_KEY`, `GROQ_MODEL` | The **fallback** AI provider (ADR 018): used only when `ANTHROPIC_API_KEY` is empty. Model: `openai/gpt-oss-120b` (or `openai/gpt-oss-20b`; JSON object mode with the schema in the prompt, priced in `pricing.ts`). With `AI_ENABLED=true` one of the two pairs is required |
| `AI_HOURLY_LIMIT_PER_SUPPLIER`, `AI_SEARCH_HOURLY_LIMIT`, `AI_DAILY_COST_CAP_USD_CENTS` | Optional, defaults `30`, `60` and `200`: AI attribute suggestions one supplier may ask for per hour, AI search interpretations one organization may ask for per hour, and what the whole platform may spend on the AI API per day (Podgorica calendar day), in US cents. Counted in the table `ai_requests` |

### Demo accounts (seed data — local and staging; on production the password comes from `SEED_DEMO_PASSWORD`)
`pnpm db:seed` (on a server: `node dist/seed.mjs` from the same image) creates the category tree and attribute definitions, then the accounts below. Users are created through Better Auth's server API (so it works with `REGISTRATION_OPEN=false`), organizations and profiles as `horeca_owner`. It then creates about 115 **generated demo products** for the suppliers (fictional brands and prices; VAT 21 %, and 7 % on milk, dairy and flour — decision 016, verify; `src/server/db/seed/product-data.ts`) — through the product services as each supplier's owner, so they pass the real validation and RLS; their SKUs and starting stock are the ones `mock-services` serves (`stock-data.ts`), a few are drafts, one per supplier is archived and one is out of stock. Last, it makes **one active demo contract** — Hotel Adriatik (`buyer-hotel`) with Gastro Oprema (`supplier-a`) — through the contract services (the buyer's owner requests, the supplier's owner accepts; `src/server/db/seed/agreements.ts`), so the cart's direct purchase mode can be seen at once; a contract that somebody ended or rejected is made again by the next run. It only adds what is missing, so it is safe to run again and never resets a password. An existing product (supplier + SKU) is skipped, never updated. **On production it refuses** to run without `SEED_DEMO_PASSWORD`, or with the README password, or with fewer than 12 characters. All company names, tax IDs and IBANs are fictional. Supplier C has a 650 bps commission override (A, B, D, E, F and G use the platform default). Supplier D — Dobra Trpeza — sells the root **Hrana**, supplier E — Zlatna Kap — the root **Pića**, alcohol included, all at 21 %, supplier F — Bukov Gaj — the root **Namještaj**, per piece, at 21 %, and supplier G — Digitalni Žal — the root **Tehnika i elektronika**, per piece, at 21 % (decision 016, step 2: a new root always comes with its supplier and products).

**Scraped products (D13-A3, optional).** With `SEED_SCRAPED_DIR` set, the seed also reads the scraper's output (`tools/scraper/`; real shop data, kept only in `.seed-private/`, never committed, not in the image) and **adds** those products next to the generated ones — it does not replace them (they cover only 7 of the 15 leaf categories; the E2E tests and the out-of-stock / draft / archived cases use the generated ones). They go to the **fictional** suppliers by category (bar and refrigeration → Gastro Oprema, tableware → Stolni Servis; no supplier carries a shop's name), with SKUs like `GO-T12345` / `SS-K67890` (prefix + source letter + the shop's id), the net price derived from the shop's VAT-inclusive price (21 %, verify), unit `pack` with `pack_qty` when the name says "SET" / "N/1" (the price is the set's), attributes **only from what the name says**, and — on local and staging — **the product's own image** from the shop (issue 313; see "Real product images" below). On production they get a dummy image like the rest. A product whose required attributes the name does not give (e.g. an ice maker's daily output, a freezer's capacity) is **skipped and logged** (`scraped product skipped`, with the reason) — nothing is invented. Off production, so is a product **without a valid image file** (`no image file`): complete products only. `mock-services` does not know these SKUs, so it answers `MOCK_DEFAULT_STOCK` (100) for them; no stock file is needed. Locally: `SEED_SCRAPED_DIR=.seed-private/scraped pnpm db:seed`; the `seed done` line then also shows `scraped` (per source: mapped / skipped).

**Demo orders (D12-B3).** Then the seed places **ten demo orders** (`src/server/db/seed/orders.ts`) so the supplier and admin screens are not empty:
- Hotel Adriatik, Gastro Oprema by contract (direct): new / confirmed / delivered / cancelled by the supplier;
- Hotel Adriatik, by card: Stolni Servis unpaid; Stolni Servis + Hotel Tekstil paid (one part shipped, one confirmed); Gastro Oprema direct + Hotel Tekstil by card, paid and all delivered;
- Kafe Bar Lipa, by card: Stolni Servis paid and delivered; Hotel Tekstil unpaid, cancelled by the buyer; Multi Trade paid and confirmed.

They go through the real code as the real owners: `createOrder` (prices, VAT, commission, ledger, pro-forma, the order e-mails and jobs) and `transitionSubOrder` (every status change, with its status e-mail). A card payment does not call the gateway: the buyer's attempt is written as the app writes it, then the receipt is booked the way the worker books a `payment.succeeded`; its provider reference `pay_seed_…` is unknown to the gateway, so no paid order is seeded cancelled. With the worker running, about 40 demo e-mails land in Mailpit and the six pro-forma PDFs are rendered. An order whose key (`seed-demo-order-01` … `-10`) exists is skipped, so a second run adds none.

**Demo prices (S1-B1).** After the orders (which therefore keep their base prices), Gastro Oprema gets **volume tiers** on Radni sto RS-120 (`GO-1004`: from 3 pcs 275,00 €, from 10 pcs 259,00 €) and Barski blender B-15 (`GO-1021`: from 5 pcs 179,00 €, from 10 pcs 169,00 €), and Hotel Adriatik gets **its own price** on Barski frižider BF-2 (`GO-1013`: 699,00 € instead of 749,00 €, from 01.12.2026, open-ended) — through the price services as the supplier's owner (`src/server/db/seed/prices.ts`). A product that already has tiers, or a price for the hotel, is left alone.

**Dummy images (D10-A4).** After the products, the seed gives every non-archived seed product that has no image one generated placeholder (an abstract pattern per category, no text or brands; `src/server/db/seed/dummy-images.ts`). Like an upload, it stores the original in Garage and then, in one transaction as the supplier's owner, adds the `pending` image row and the `image.resize` job (`src/server/db/seed/product-images.ts`). **The running worker writes the three sizes** — run `pnpm worker:dev` (locally) or keep the worker up (server); until then the screens show the "no image" placeholder. The seed therefore needs the `S3_*` variables and a reachable bucket (it checks first and stops with one error). A second run attaches nothing.

**Real product images (issue 313).** A seed product with a real image file gets that file instead of the dummy, by the same steps, checked with the **upload rules** (type from the first bytes, at most 5 MB; a file that breaks them is logged — `seed image file not used` — and counts as missing). Two places: the scraper's downloads in `SEED_SCRAPED_DIR/images/<source>-<id>.<ext>` (`pnpm exec tsx tools/scraper/cli.ts --contact … --images-only`, tools/scraper/README.md), and `SEED_IMAGES_DIR/<SKU>.<ext>` for any seed product (that one wins) — for the generated products these are written by `pnpm exec tsx tools/scraper/sku-images-cli.ts --contact …` from the reviewed mapping `tools/scraper/sku-images.tsv`, with a contact sheet to check them (tools/scraper/README.md → "Images by SKU"; 45 SKUs from the shops, 59 from Wikimedia Commons where the shops sell no such product — the 12 food products, the 11 drinks, 9 pieces of furniture and 9 electronic devices among them — and 11 keep the dummy). **Most Commons photos are CC BY / CC BY-SA: before any public use they need a credits line (author, licence, link — recorded in `.seed-private/images/sources.json`), which the app does not have — that is why `SEED_IMAGES_DIR` is refused on production.** A product that has **only the seed's own dummy** (one PNG of exactly the dummy's byte size) gets it **replaced** — the dummy is deleted (its objects are purged by the worker) and the file added in one transaction — so a re-run fixes an environment seeded earlier without a reset; the `seed done` line shows `dummyImagesReplaced`. A product with any other image (a supplier's) is left alone. A second run changes nothing. **Content decision: the shops' photos (and the Commons photos by SKU) are for local and staging only, never production** — on production the seed stops while `SEED_SCRAPED_DIR/images/` exists or `SEED_IMAGES_DIR` is set. Locally: `SEED_SCRAPED_DIR=.seed-private/scraped SEED_IMAGES_DIR=.seed-private/images pnpm db:seed` (with `pnpm worker:dev` running, so the sizes get written). A product already seeded with a real image keeps it (only the seed's own dummy is replaced), so check the contact sheet before seeding a server.

**Server seed** (one-shot container of the deployed image, on the environment's Compose network, with the whole env file — `garage`, `postgres` in its URLs resolve there because they are the Compose service names):

```
SHA=$(cat /opt/horeca/<env>/deployed-sha)
sudo docker run --rm --network horeca-<env>_default --env-file /opt/horeca/<env>/.env \
  ghcr.io/horeca-ai-dev/horeca-marketplace:$SHA node dist/seed.mjs
```

With the scraped products (D13-A3; production on D14-A2): the data is copied to `/opt/horeca/<env>/seed-private/scraped/` by hand (owner `deploy`, directory 755, files 644 — the container's `node` user must read them) and mounted **read-only**. **Staging** gets the `*.json` files **and** the `images/` folder (issue 313; without it the seed stops). **Production gets only the `*.json` files — never `images/`** (the shops' photos are not used there; the seed refuses to run when it finds them):

```
SHA=$(cat /opt/horeca/<env>/deployed-sha)
sudo docker run --rm --network horeca-<env>_default --env-file /opt/horeca/<env>/.env \
  -v /opt/horeca/<env>/seed-private/scraped:/seed-private/scraped:ro -e SEED_SCRAPED_DIR=/seed-private/scraped \
  ghcr.io/horeca-ai-dev/horeca-marketplace:$SHA node dist/seed.mjs
```
**Staging only — images by SKU (issue 313):** copy `.seed-private/images/` to `/opt/horeca/staging/seed-private/images/` the same way (owner `deploy`, 755 / 644; `contact-sheet.html` and `sources.json` may stay, the seed reads only `<SKU>.<ext>`) and add `-v /opt/horeca/staging/seed-private/images:/seed-private/images:ro -e SEED_IMAGES_DIR=/seed-private/images` to the command above. **Never on production** — there the seed refuses to run with `SEED_IMAGES_DIR` set.

Its last log line (`seed done`) lists what it ADDED — all zeros on a repeat. Not wired into `deploy.sh` yet (D14-A2).

**Category names and root order (decision 016).** The roots are named by the kind of supplier that sells there and shown in a fixed order (`ROOT_ORDER` in `src/server/db/seed/catalogue-data.ts`). A database seeded before that is brought up to date by the next seed run: a category that still has the old seed name or position gets the new one (`categoriesRenamed` / `categoriesReordered` in the last log line), a name the admin edited stays, paths, slugs and ids never change. The search documents carry the category names and the seed enqueues no sync job, so **on each server run the seed and then the reindex**: `docker compose -p horeca-<env> exec -T worker node dist/search-reindex.mjs` (the nightly reindex would also do it, at 03:00). Sibling names are unique only in the category service, not in the database — before the first run check that no category made by hand already has one of the new names (`select path, name from categories where depth = 1 order by position`).

**Sample import CSVs (D10-A4)** in [`docs/samples/csv/`](docs/samples/csv/), generated from the seed products by `pnpm samples:csv` (a unit test fails while they are stale). Both are for **Supplier B** (`supplier-b@demo.local`), category **Stolno posuđe › Čaše** (`tableware.glasses`):
- `supplier-b-glasses.csv` — `;` separator, decimal commas, Supplier B's existing glasses with an empty `status`: every row valid; importing it updates them with the same values (statuses kept), so it can be imported repeatedly.
- `supplier-b-glasses-errors.csv` — `,` separator: rows 2–3 valid, rows 4–19 each with ONE error, in this order: empty name · invalid SKU · duplicate SKU · unknown unit · price with 3 decimals · decimal comma in a `,` file · VAT 2000 · minimum not a multiple of the step · order step 0 · short GTIN · status `published` · volume out of range · volume `300ml` · unknown glass type · boolean `maybe` · a row with 5 cells.

| Account | E-mail | Password |
|---|---|---|
| Platform admin | `admin@demo.local` | `Demo-1234!` |
| Supplier A / B / C / D / E / F / G (owners; created by the seed — suppliers cannot self-register; D sells food, E drinks, F furniture, G electronics) | `supplier-a@demo.local` … `supplier-g@demo.local` | `Demo-1234!` |
| Buyer: hotel / café | `buyer-hotel@demo.local`, `buyer-cafe@demo.local` | `Demo-1234!` |
| One company, two organizations (buyer + supplier) | `multi@demo.local` | `Demo-1234!` |

## Scripts
`pnpm dev` · `pnpm worker:dev` · `pnpm mock:dev` (mock-services on `127.0.0.1:4010`) · `pnpm build` · `pnpm build:entries` (bundles worker, migrate, seed, search reindex, mock-services and the PDF probe into `dist/`) · `pnpm start` · `pnpm lint` · `pnpm typecheck` (`next typegen` + `tsc --noEmit`) · `pnpm format` · `pnpm format:check` · `pnpm test` · `pnpm test:integration` · `pnpm test:rls` (RLS tests with psql on a throwaway database; needs the Compose Postgres) · `pnpm test:e2e` · `pnpm db:generate` · `pnpm db:migrate` · `pnpm db:seed` · `pnpm db:reset` · `pnpm search:reindex` · `pnpm samples:csv` (regenerate `docs/samples/csv/`) · `pnpm ai:eval` (the AI evaluation set against the real Claude API — costs money, see Testing → AI evaluation) · `scripts/smoke-g0.sh` (G0 smoke test; env `SMOKE_BASE_URL`, `SMOKE_BASIC_AUTH_USER`/`_PASS`)

## Project structure
```
src/
  app/              # (public)/ auth pages, kupac/ (buyer), dobavljac/ (supplier), admin/ route areas; api/ (only the listed route handlers)
  components/       # ui/ (shadcn primitives), domain/ (ProductCard, FilterSidebar, MoneyText…)
  server/
    domain/         # services, policy, money, state machines — framework-free
    db/             # Drizzle schema, migrations, withTx(), scoped query helpers
    jobs/           # pg-boss queues and processors
    search/         # Meilisearch client + searchProducts()
    email/          # sendEmail() adapter (SMTP) + React Email templates
    storage/        # put / get / delete / head / list via the S3 API (Garage)
  lib/              # shared Zod schemas, formatting
  env.core.ts       # runtime config (Zod, assertEnv) — the only reader of process.env
  env.ts            # server-only re-export for Next.js code
  instrumentation.ts # web startup: assertEnv("web")
  worker.ts         # worker entry point
deploy/             # compose.yml (one file, per-env .env), deploy.sh, backup.sh, Nginx site examples, postgres/init/
docs/               # specification/, decisions-9-11/ (schema drafts, matrix, money rules, RLS tests), decisions/ (ADRs), diagrams/
tests/              # unit/, integration/, e2e/
```

## Testing
- **Unit / property (Vitest + fast-check):** money, order splitting, commission, state machines, CSV row validation, policy.
- **Integration (Testcontainers):** real Postgres (a fresh container per run: the same init script, then the migrate entry — see `tests/integration/global-setup.ts`; Meilisearch joins with D7)  — transactions and rollback, RLS (the SQL tests from `docs/decisions-9-11/tests/`, run with `psql`, edited only as `APPLIED.md` lists), authorization matrix (supplier A vs B, buyer A vs B, every role), search visibility, checkout locking.
- **Money:** `money-vectors.json` worked examples as unit-test vectors + fast-check invariants.
- **E2E (Playwright):** smoke test after every staging deploy; full Definition-of-Done suite before each gate.
  - `pnpm test:e2e` (`tests/e2e/`, `playwright.config.ts`, variables in `tests/e2e/env.ts`) runs against an app that is **already running** — it starts nothing. Locally: the Compose services, `pnpm build && npx next start -p 3000` (Better Auth's URL is `localhost:3000`), `pnpm worker:dev` and `pnpm mock:dev`, then `E2E_BROWSER_CHANNEL=msedge pnpm test:e2e` on a machine without Playwright's own Chromium (Windows has Edge). Another environment: `E2E_BASE_URL=… E2E_PASSWORD=… pnpm test:e2e`; **staging** is behind Nginx basic auth, so also `E2E_BASIC_AUTH_USER` / `E2E_BASIC_AUTH_PASS` (the staging login — keep them in your git-ignored `.env`, never in a command you share). Playwright sends them only to the base URL's origin. That environment's worker and mock-services must run (payment events, PDF, stock, the gateway page).
  - The tests log in with the seed's demo accounts (password `E2E_PASSWORD`, default `SEED_DEMO_PASSWORD` from `.env`) and place **real orders** in that environment's database. Not run in CI on every PR. On failure: a screenshot and a trace in `test-results/e2e/`, the report in `playwright-report/` (`npx playwright show-report`).
  - `definition-of-done.spec.ts` (D13-B3) — gate G3's Definition of Done on ONE order, steps in order (it stops at the first failure): search with category, price and supplier filters (≥ 3 suppliers have products) · Hotel Adriatik orders from Gastro Oprema **direct** and Stolni Servis on the **platform** and pays the card part with `4242 4242 4242 4242` on the gateway's hosted page → „Plaćeno“ · the buyer gets the pro-forma PDF · each supplier sees only its own sub-order · Stolni Servis opens Gastro Oprema's sub-order by its real id → not-found page · a supplier asks for the pro-forma → 404 · the admin finds „Provizija <sub-order>“ in each supplier's ledger. Needs the worker (payment event, PDF) and mock-services (stock, gateway). The products it orders have a large starting stock in mock-services (`stock-data.ts`), whose stock is in memory: every run takes one of each until it restarts.
  - `failure-scenes.spec.ts` (D15-B1) — the demo's failure scenes: **a.** a declined card (`4000 0000 0000 0002`) leaves the card part unpaid, „Platite ponovo“ with the success card pays it · **b.** a callback signed with the wrong secret → 401 · **c.** the gateway admin's "replay last callback" → the order stays „Plaćeno“ (no second booking) · **d.** Hotel Tekstil's stock API is down → only its group cannot be ordered, the rest is ordered and its line stays in the cart. **c and d are skipped** unless the environment has what they need, which staging and production do not:
    - c: the mock gateway's admin (never public): `E2E_GATEWAY_ADMIN_URL` (e.g. `http://127.0.0.1:3112/gateway/admin`) + `E2E_GATEWAY_ADMIN_USER` / `E2E_GATEWAY_ADMIN_PASS` = that mock-services' `MOCK_GATEWAY_ADMIN_USER` / `_PASSWORD` (all three or none).
    - d: mock-services started with `MOCK_SUPPLIER_BEHAVIOUR='{"demo-supplier-c":{"mode":"down"}}'`, and `E2E_SUPPLIER_DOWN=demo-supplier-c`. Remove the setting (and restart mock-services) afterwards — Hotel Tekstil stays unorderable while it is set.
    - The laptop fallback (Deployment & releases → Laptop fallback) can run all four: add the two `MOCK_…` settings to `deploy/.env.laptop` and recreate mock-services. Payment expiry is not an E2E scene (it waits 30 minutes): `tests/integration/payment-expire.test.ts` covers it.
  - `prices.spec.ts` (S1-A1) — read-only: on the product page the hotel sees „Vaša cijena“ 699,00 € (base 749,00 €) for Barski frižider BF-2, the café only the base price; Radni sto RS-120 lists its two volume tiers. Needs the seed's demo prices unchanged.
  - `direct-order.spec.ts` (D10-B2) — the hotel orders directly from Gastro Oprema under the seeded contract (stock badges, cart mode, checkout, confirmation).
  - Shared steps (log in, empty the cart, add a product) are in `tests/e2e/helpers.ts`; each person in a test gets their own browser context.
  - A page that streams (it has a `loading.tsx`) shows the not-found page with **HTTP 200** and `noindex` when its read fails, not 404 — Next.js has already sent the status. Route handlers (PDF, uploads) do answer 404.

### AI evaluation (D17-A2)
How good the AI attribute suggestion (S3) is, measured on a fixed set — not a test, and **never run in CI** (it calls the real Claude API and costs money).
- **The set:** 15 invented, messy product descriptions in `tools/ai-eval/cases.ts`, each for a seeded leaf category, with the value expected for **every** attribute of that category (`null` = the description does not say, so nothing may be suggested): 5 typical, 3 with typos / no diacritics / abbreviations, 2 that need a unit conversion, 2 ambiguous, 1 that says nothing about the product, 2 with a prompt injection in the description. A unit test keeps the set true to the seed (keys, options, ranges).
- **The runner** calls the same code as the `ai.suggest` job (`suggestAttributes` in `src/server/ai/client.ts`: the same prompt, JSON schema and output check), with the attribute definitions from the seed data — no database, no `ai_requests` row, so the platform's hourly limit and daily cap do not count it.
- **Scoring**, per field: correct · missed (stated, not suggested) · wrong · invented (suggested, not stated). Enum and boolean values must be equal; numbers too (only floating-point noise is tolerated). A case passes when every field is correct; a failed call (`MODEL_ERROR`, `TIMEOUT`, `INVALID_OUTPUT`) fails the case and all its fields. Values the output check dropped are counted separately. The report gives cases passed, field accuracy, precision, recall, latency (median, max), tokens and cost (from `src/server/ai/pricing.ts`).
- **Run it** on a laptop, with `ANTHROPIC_API_KEY` in the git-ignored `.env` and **the same `ANTHROPIC_MODEL` as production**, so the numbers describe what users get (`AI_ENABLED` does not matter here): `pnpm ai:eval` prints the report; `pnpm ai:eval --write` also saves it as `docs/ai-evaluation.md` (only a run of the whole set). Without a key or with a model that has no price it refuses before calling anything. Cost guard: `--max-cases N` (default: all 15) and `--max-cents N` (default 100 US cents) — the run stops before the next call once the limit is reached, so it can pass it by at most one call. `--delay-ms N` (default 0) waits N ms between two calls — **on Groq's free plan use `--delay-ms 10000`**: back to back, its rate limit answers 429 from about the ninth call on and those cases count as failed. Last run: 11.12.2026 on Groq, openai/gpt-oss-120b (no Anthropic key with credit, ADR 018): 15/15 cases fully correct, field accuracy 100 % (64/64 fields), precision 100 %, recall 100 %, 0.51 US cents in total. One run on a 15-case set — full report: docs/ai-evaluation.md.
- **What is written:** case ids, attribute keys, expected and checked values, counts, tokens, cost — never the key, a description or the model's raw answer.
- **Results:** in `docs/ai-evaluation.md`, summarised in "Last run" above. The natural-language search (S4) is **not evaluated yet**.

## Git workflow
- `main` is protected: no direct pushes, no force-pushes; PR required with green checks and linear history. **Required approvals: 0** — the author merges once CI is green.
- Reviews (≈ 1h per person per day): a **light daily read of the other member's merged PRs** ("do I understand what this does and why?"), a Claude Code review when wanted, and the daily explain-back (`docs/explain-back.md`).
- Branches: `type/issue-short-description` (e.g. `feat/14-csv-import`). Types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`, `infra`.
- Commits: **Conventional Commits** (`feat(catalogue): validate CSV rows against attribute schema`).
- Merge: **rebase-and-merge** (keeps both members' commits). Clean up WIP commits before merging. Use `Co-authored-by:` when helping on the other's branch.
- PRs: **one per feature slice** (2–3 per person per day), aim < 400 changed lines, link the tasks (`Closes #14`), fill in the template checklist. Branches need not be up to date with `main` before merging.
- Migration conflict after rebase: delete your generated migration, regenerate, commit.

### Toolset
| Tool | Purpose | Runs |
|---|---|---|
| GitHub branch ruleset on `main` | PR + green checks + linear history (0 required approvals — author merges); no direct/force push; "up to date" not required | GitHub |
| Husky | Installs Git hooks for both members | Local |
| lint-staged | `pre-commit`: ESLint + Prettier on staged files | Local |
| commitlint (`@commitlint/config-conventional`) | `commit-msg`: Conventional Commits | Local + CI |
| `pre-push` hook | `tsc --noEmit` | Local |
| ESLint (`eslint-config-next`, import boundaries, `process.env`/`NEXT_PUBLIC_` bans) | Code quality and architecture rules | Local + CI |
| Prettier (+ `prettier-plugin-tailwindcss`) | Formatting | Local + CI |
| `.github/pull_request_template.md` | PR checklist | GitHub |
| gitleaks | Secret scanning | CI |
| GitHub Issues + Projects | Tasks linked to branches and PRs | GitHub |

Local hooks can be skipped; CI re-runs every check and is what protects `main`.

### PR checklist (template)
- What and why · how to test · screenshots for UI changes
- Tests added/updated for changed logic
- Authorization considered (who can call this, scoped to the actor's organization?)
- Migration tested locally on a copy of the seed data
- No secrets or `.env` values
- Spec/README updated if a decision changed
- I can explain every line, including code generated by Claude

## CI/CD
```mermaid
flowchart LR
  PR[PR opened / updated] --> CI["CI checks<br/>lint · format · typecheck · commitlint<br/>gitleaks · audit · unit · integration<br/>RLS SQL tests · migration check · build"]
  CI --> REV[Author rebase-merges<br/>once CI is green]
  REV --> MAIN["CI again on main<br/>(the merged commit)"]
  MAIN -->|green| IMG[Build image once<br/>tag = SHA → GHCR]
  MAIN -->|red or cancelled| STOP[No deploy]
  IMG --> STG[Staging: migrate → restart<br/>→ health → E2E smoke]
  STG --> APR{Manual approval}
  APR --> PROD[Production: pg_dump → migrate<br/>→ restart → health]
  PROD -->|healthy| PSMK[Read-only<br/>production smoke]
  PSMK -->|passed| TAG[Tag vX.Y.Z + GitHub Release]
  PROD -->|unhealthy| RB[Manual: redeploy previous SHA]
```
- **PR checks** run in parallel on GitHub runners (target < 10 min); a new push cancels the stale run. *Migration check* = `drizzle-kit check` + applying all migrations to an empty database; *RLS SQL tests* = `rls_tests.sql` via `psql`.
- **Image:** multi-stage `Dockerfile`, Next.js `output: 'standalone'`, one image with four entry points. It runs as the non-root `node` user; the build needs no runtime variables (`SKIP_ENV_VALIDATION=1` in the build stage).

  | Entry | Command | Notes |
  |---|---|---|
  | web | `node web/server.js` (default) | listens on `:3000`; needs the web variables (`assertEnv("web")`) |
  | worker | `node dist/worker.mjs` | needs `DATABASE_WORKER_URL`, `SMTP_URL`, …; Chromium headless shell for PDFs |
  | migrate | `node dist/migrate.mjs` | one-shot, `DATABASE_MIGRATE_URL` only; exits non-zero on failure |
  | mock-services | `node dist/mock-services.mjs` | listens on `:4010`; supplier stock API and the card gateway under `/gateway/` (API, admin and the hosted card page `/gateway/pay/{id}`); needs `SUPPLIER_API_KEY`, `PAYMENT_GATEWAY_API_KEY`, `PAYMENT_WEBHOOK_SECRET` — **no database**, state in memory |

  (`node dist/seed.mjs`, `node dist/search-reindex.mjs` and `node dist/pdf-probe.mjs` are one-shot tools in the same image, not services. The reindex rebuilds the Meilisearch product index from Postgres — after a fresh environment, a restored dump or a lost Meilisearch volume; run it in the worker container, which has the variables it needs: `docker compose -p horeca-staging exec -T worker node dist/search-reindex.mjs`. The worker also runs the same rebuild every night at 03:00 Montenegro time (job `search.reindex`), applies the index settings when it starts, and retries a failed `search.sync` job 5 times with a growing wait (from 30 s, at most 10 min); every request to Meilisearch gives up after 3 s. The PDF probe is the Chromium check below, "PDF probe".)

  No media volume: media lives in the environment's Garage, reached over the S3 API (decision 013). The image has no `curl`: a Compose healthcheck uses `node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"`. Run containers with `init: true` so signals reach Node.
  `--build-arg INSTALL_CHROMIUM=0` skips the Chromium download (fonts stay) for local builds on a network that blocks `storage.googleapis.com` — that image cannot render PDFs; CI and the release image always use the default `1`.
- **Deploy trigger (MR-A1):** the Deploy workflow never runs on `push`. It starts when the **CI workflow finishes on `main`** (`workflow_run`, `branches: [main]`) and its `build` job — which every other job needs — runs only if that CI run **succeeded**, was started by a **push** to `main` and belongs to this repository. A commit whose CI is red or cancelled is not built and not deployed. What follows from that:
  - A deploy starts only when CI is done, so staging gets a merge about one CI run (≈ 10 min) later than before.
  - CI runs of pull requests start no Deploy run (the `branches` filter). A red or cancelled CI run on `main` leaves a **skipped** Deploy run in the Actions list — that is the gate working.
  - CI on `main` cancels its older run when a new push arrives, so of two merges close together only the second is deployed (it contains the first).
  - The workflow file always comes from `main`, but checkout, image tag, deploy and release tag use the commit CI tested (`workflow_run.head_sha`, `DEPLOY_SHA` in the workflow). Each run is named after that commit's subject and CI run number, and its summary links the CI run.
  - **Re-running a CI run of `main` deploys its commit again** when it ends green: the way out of a flaky red CI — and, for an old run, a redeploy of that old commit to staging (with a production approval request). Do not re-run old `main` CI runs without meaning that.
  - **Manual override:** Actions → Deploy → **Run workflow** on `main` (`workflow_dispatch`) deploys the head of `main` **without waiting for CI**. Use it only when CI is known green for that commit or cannot run; other branches build an image but never deploy.
  - The trigger names the CI workflow by its `name: CI` — renaming it stops every deploy without an error.
- **Migrations** run as a one-off `migrate` container using Drizzle's runtime migrator.
- **Deploy** over SSH as the dedicated `deploy` user running `deploy.sh <env> <sha>`. The server is reachable only through Tailscale, so the deploy job first joins the tailnet with the official **Tailscale GitHub Action** (`tailscale/github-action@v4`) using **Tailscale federated identity (workload identity federation)** — no long-lived Tailscale secret. The workflow sets `permissions: id-token: write` and passes `oauth-client-id`, `audience` and `tags: tag:ci`. The federated credential trusts only GitHub jobs whose subject matches `repo:horeca-ai-dev@360824986/horeca-marketplace@1470667672:environment:*` (the deploy jobs in the `staging` / `production` Environments). The tailnet grant allows `tag:ci` only `tcp:22` on the server's Tailscale IP. GitHub stores the SSH key (secret) and `TS_OAUTH_CLIENT_ID` + `TS_AUDIENCE` (identifiers, not sensitive) per Environment. **Each Environment has its own SSH key**, and the server lets each key deploy only its own environment (mentor review E1; "One-time server setup" step 4): the staging job cannot deploy production.
- **E2E on staging:** a smoke test after every deploy; the full suite before each gate. Playwright runs from GitHub against the staging URL; basic-auth credentials are a GitHub Environment secret; tests create unique data per run.
- **Dependabot:** security updates only.

## Deployment & releases

### Flow
- `main` is the only long-lived branch. There are no staging/prod branches.
- Every merge to `main` whose **CI on `main` is green** builds one Docker image (tagged with the commit SHA) and deploys it to **staging** automatically (CI/CD → Deploy trigger).
- **Production** deploys the same image after manual approval. Required reviewers: both team members.

### Approving a production deploy
1. Actions → open the workflow run → **Review deployments** (shown once `smoke test staging` has passed).
2. Select `production` → **Approve and deploy**.
3. Only one approval request is pending at a time (concurrency group `production`). A newer merge replaces the older request, so approving ships everything merged since the last production deploy. A running production deploy is never cancelled.
4. After the deploy: `smoke test production` (`scripts/smoke-production.sh`: health, the login page renders, a wrong password → 401 — **read-only, no sign-up, no test data**) and then `tag the release`.

### Releases & versioning
- After a production deploy passes its health gate **and** the production smoke test, the `release` job:
  - runs `scripts/next-version.sh <sha>`: Conventional Commits since the newest `vX.Y.Z` tag that is an ancestor of the deployed SHA — `fix` → patch, `feat` → minor, breaking (`type!:` or a `BREAKING CHANGE:` footer) → major, **but minor while the major is 0**; no tag yet → `v0.1.0`;
  - creates the tag on the deployed SHA through the GitHub API with the workflow token (`contents: write`, no third-party action) and a GitHub Release whose notes are the commit list.
- No tag when there is nothing to release: the SHA is already tagged, it is older than the newest release (a rollback), or only `docs` / `chore` / `ci` / … commits since the last tag.
- A tag exists only for versions that actually ran in production. Failed or rolled-back deploys are never tagged. The Docker image keeps its SHA tag only (no version tag on the image).
- During development versions are `0.x.y`; `v1.0.0` is cut manually for the final demo (`git tag v1.0.0 <sha> && git push origin v1.0.0` on a SHA that runs in production).

### Fixing problems
- CI fails on a PR → push fixes to the same branch; the PR updates.
- Bug found on staging or production → new branch → PR → merge → verify on staging → approve to production.
- Nothing reaches production without passing staging.

### Rollback (manual)
- Every production deploy takes a `pg_dump` first (`/var/backups/horeca/production/pre-deploy/db-<UTC>-was-<previous SHA, 12>.dump`, newest 5 kept) — before the migration; a failed dump stops the deploy.
- If production is broken after a deploy, **re-run the deploy with the previous SHA**: Actions → the Deploy run of the previous release (Releases page → its commit) → **Re-run jobs** → `deploy production` (a re-run keeps that run's commit; asks for approval again; smoke runs after it; no tag is created for an older SHA). Without GitHub: from a machine on the tailnet with the deploy key, `ssh deploy@<server> "production <previous sha>"`.
- **A rollback past a migration passes the health gate** (MR-A5): the old image finds the database *ahead* of it (more migrations applied than it knows), and `/api/health` reports that as `"migrations":"ahead"`, status `degraded`, HTTP 200. Its migrate step has nothing to apply. A database *behind* the image, or one whose migrations cannot be read, stays 503. The gate passing means "the old version started", **not** "the old code fits the newer schema": an added table or column is harmless, a dropped or renamed one breaks the old code at run time — read the migration before rolling back past it. Health stays `degraded` until a version that knows the migration is deployed again. *(Works only when the older image already contains this rule — images built before MR-A5 still answer 503 on a newer database.)*
- **If the health gate fails**, `deploy.sh` starts the previous version again (the SHA in `deployed-sha`: web, worker and mock-services; no migrate, no restore) and exits non-zero, so the Deploy job is red while the environment serves the version it served before. `deployed-sha` changes only after a passed gate. The database stays as the failed deploy left it — its migration has already run, so the previous version reports `degraded` (see above). Nothing to fall back to on the very first deploy; after a failed `staging-reset` the previous version starts on the empty, re-migrated database.
- If a **migration broke data** (or the old code cannot work with the newer schema), as an admin on the server: stop web + worker (`docker compose -p horeca-production stop web worker`), check the dump with `deploy/restore-test.sh <dump>`, restore it into the production database (`pg_restore --clean --if-exists --single-transaction --exit-on-error -U postgres -d horeca` via `docker compose exec -T postgres`, dump on stdin), then redeploy the SHA named in the dump's file name. Data written after the dump is lost — say so before doing it. *(This in-place restore is not rehearsed; the restore test covers a fresh throwaway database.)*
- The health check gates deploys on Postgres + migration version only (database unreachable, or migrations behind the image → 503); Meilisearch, Mailpit, Garage, the worker and mock-services are reported as degraded, not blocking, and so is a database ahead of the image. The staging smoke test fails on "degraded" unless search, mail, storage and the worker are all ok — so only mock-services is not ok, or the database is ahead after a rollback (then a warning); the production smoke test only warns.

### Deploy files (staging since D3, production since D5-A1)
| File | Installed on the server as | What it does |
|---|---|---|
| `.github/workflows/deploy.yml` | — | CI green on a push to `main` (`workflow_run`; or a manual `workflow_dispatch`) → build + push `ghcr.io/horeca-ai-dev/horeca-marketplace:<sha>` → join the tailnet → `ssh deploy@… "staging <sha>"` → `scripts/smoke-g0.sh` → **approval** (Environment `production`) → `ssh deploy@… "production <sha>"` → `scripts/smoke-production.sh` → `scripts/next-version.sh` → tag + GitHub Release |
| `deploy/deploy.sh` | `/opt/horeca/bin/deploy.sh` (root, 755) | the forced command of both deploy keys, each with its scope (`--only staging` / `--only production` in `authorized_keys`): a request for the other environment, or from a key line without a scope, is refused before anything runs. `staging <sha>` = pull → Postgres up (waits) → Meilisearch, Mailpit, Garage, mock-services up (never waited for) → migrate (one-off) → `up` web + worker → wait ≤ 90 s for `/api/health` 200 (**no 200 → the previous `deployed-sha` is started again and the script exits 1**) → write `deployed-sha` → prune images (keep 5 SHAs); `staging-reset <sha>` = the same after `down --volumes` (**deletes all staging data**, Garage's bucket and key included — run the Garage setup again afterwards, see below; the Postgres init script runs only on an empty volume, so this is also how changed DB passwords take effect; no seed entry yet → staging starts empty); `production <sha>` = pull → Postgres up → **pre-deploy `pg_dump`** → the same steps (never a reset; `staging-reset` stays staging-only). Log: `/opt/horeca/<env>/deploy.log`; current SHA: `/opt/horeca/<env>/deployed-sha` |
| `deploy/compose.yml` + `deploy/postgres/init/` + `deploy/garage/garage.toml` | `/opt/horeca/deploy/` (same relative paths) | one Compose file for both environments; project `horeca-<APP_ENV>` (`horeca-staging` / `horeca-production`); values from `/opt/horeca/<env>/.env`. Services: web, worker, Postgres, Meilisearch, Mailpit, Garage (`dxflrs/garage:v2.5.0`, no ports, 128m, volumes `garage-meta` / `garage-data`); one-offs `migrate` (profile `migrate`) and `media-backup` (`rclone/rclone:1.75.2`, profile `backup`) |
| `scripts/garage-setup.sh` | `/opt/horeca/bin/garage-setup.sh` (root, 755) | once per environment (and after every `staging-reset`): Garage layout, bucket `horeca-media`, app key with read/write on it — prints `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` **once**; safe to repeat |
| `deploy/env.staging.example`, `deploy/env.production.example` | templates for `/opt/horeca/<env>/.env` (deploy, 600) | every key; hosts are the Compose service names; production: ports 3102 / 8127, `REGISTRATION_OPEN=false`, its own secrets |
| `deploy/nginx/horeca-upgrade-map.conf.example` | `/etc/nginx/conf.d/horeca-upgrade-map.conf` | WebSocket `map` for `/_mail/`, shared by both sites |
| `deploy/nginx/horeca-staging.conf.example` | `/etc/nginx/sites-available/horeca-staging` | `listen <SERVER_TAILSCALE_IP>:8081` — the Tailscale address only (shared with production, told apart by `server_name`) → `127.0.0.1:3101`, basic auth, plus the **only** `default_server` on that address:port (unknown Host → 444; the production site uses a plain `listen <SERVER_TAILSCALE_IP>:8081;`), real IP from the friend's proxy, `/_mail/` → Mailpit, `/gateway/pay/{id}` (regex location, the gateway's id rule) → `127.0.0.1:3111` |
| `deploy/nginx/horeca-production.conf.example` | `/etc/nginx/sites-available/horeca-production` | plain `listen <SERVER_TAILSCALE_IP>:8081;` (no `default_server`), `server_name horeca.bogdandelic.online` → `127.0.0.1:3102`, **no** basic auth for the app; `/_mail/` → `127.0.0.1:8127` behind basic auth (`/etc/nginx/htpasswd/horeca-production-mail`); `/gateway/pay/{id}` → `127.0.0.1:3112` |
| `deploy/backup.sh` + `deploy/cron.example` | `/opt/horeca/bin/backup.sh`, `/etc/cron.d/horeca-backup` | nightly `pg_dump` → `/var/backups/horeca/<env>/nightly/` (keep 7) + `rclone copy` of the bucket → `/var/backups/horeca/<env>/media/`; the cron line runs it for production at 03:15 |
| `deploy/restore-test.sh` | `/opt/horeca/bin/restore-test.sh` (root, 755) | restores a dump into a throwaway Postgres (no network, our init script, random passwords) and checks the three logins, grants, RLS policies, the pg-boss schema and every table's row count against the dump |
| `scripts/smoke-g0.sh` | — | G0 smoke test (bash + curl): health, sign-up, sign-in, `/podesavanje-firme` (a signed-in user without a company), its Server Action (same Origin with an empty company → `validationErrors` envelope, nothing created; foreign Origin → refused), wrong password → 401; prints the manual two-network rate-limit check |
| `scripts/smoke-production.sh` | — | read-only production smoke test: `/api/health` (degraded = warning), `/prijava` renders, wrong password → 401; no sign-up, no test data |
| `scripts/next-version.sh` | — | next release tag from the Conventional Commits since the last tag (see Releases & versioning) |

**⚠️ Drift:** the server does not pull deploy files from Git. When `deploy/compose.yml`, `deploy/postgres/init/`, `deploy/garage/garage.toml`, `deploy.sh`, `backup.sh`, `restore-test.sh`, `scripts/garage-setup.sh` or an Nginx example changes, copy it to the server by hand in the same session as the merge (the next deploy uses whatever is on the server).

**Memory:** our project gets ≈ 4 GB for staging + production together. Staging defaults (override in `.env`): web 384m, worker 768m, Postgres 384m, Meilisearch 256m, Mailpit 64m, Garage 128m, migrate 256m, media-backup 128m (≈ 2 GB running). **Stop staging when not testing** (`docker compose -p horeca-staging stop`, as `deploy`); production stays up.

**Not covered by G0:** the Server Action running as `horeca_app` with the RLS context set — the smoke user has no organization (only our registration creates one; form D4-A3). Proven by the D4/D5 RLS tests.

### Meilisearch keys (mentor review E1)
On the servers nothing but the Meilisearch container has the master key. `deploy/compose.yml` gives each app container its own key as `MEILI_API_KEY`, both limited to the index `products` and without an expiry date:

| `.env` line | Container | Actions | Used for |
|---|---|---|---|
| `MEILI_SEARCH_KEY` | web | `search` | `searchProducts()` (`POST /multi-search`) — the only call web makes; the health check's `GET /health` sends no key |
| `MEILI_WORKER_KEY` | worker | `documents.add`, `documents.get`, `documents.delete`, `settings.update`, `indexes.create`, `tasks.get` | the sync jobs, the nightly reindex and `node dist/search-reindex.mjs` (run in the worker container): settings, add / list / delete documents, wait for the task; `indexes.create` because the first write on an empty volume creates the index |

`migrate` and the seed never call Meilisearch (the seed only enqueues `search.sync` jobs for the worker), so they need no key. The web key cannot change settings or documents and the worker key cannot search — `tests/integration/search-keys.test.ts` proves both against a real Meilisearch, with these action lists.

**Creating the keys** (once per environment, and again after every `staging-reset`): Meilisearch has no published port, so the keys API is called with `curl` **inside its container**, which reads the master key from its own environment — the master key never appears on a command line of the host. Each command appends its line to the environment's `.env` (the file must end with a newline; an admin user runs them):

```
E=staging
sudo docker exec horeca-$E-meilisearch-1 sh -c 'curl -fsS -X POST http://127.0.0.1:7700/keys -H "Authorization: Bearer $MEILI_MASTER_KEY" -H "Content-Type: application/json" --data-binary "{\"uid\":\"00000000-0000-4000-8000-000000000001\",\"name\":\"horeca-web\",\"actions\":[\"search\"],\"indexes\":[\"products\"],\"expiresAt\":null}"' | sed -n -E 's/.*"key":"([^"]+)".*/MEILI_SEARCH_KEY=\1/p' | awk 1 | sudo -u deploy tee -a /opt/horeca/$E/.env >/dev/null
sudo docker exec horeca-$E-meilisearch-1 sh -c 'curl -fsS -X POST http://127.0.0.1:7700/keys -H "Authorization: Bearer $MEILI_MASTER_KEY" -H "Content-Type: application/json" --data-binary "{\"uid\":\"00000000-0000-4000-8000-000000000002\",\"name\":\"horeca-worker\",\"actions\":[\"documents.add\",\"documents.get\",\"documents.delete\",\"settings.update\",\"indexes.create\",\"tasks.get\"],\"indexes\":[\"products\"],\"expiresAt\":null}"' | sed -n -E 's/.*"key":"([^"]+)".*/MEILI_WORKER_KEY=\1/p' | awk 1 | sudo -u deploy tee -a /opt/horeca/$E/.env >/dev/null
sudo grep -cE '^MEILI_(SEARCH|WORKER)_KEY=[0-9a-f]{64}$' /opt/horeca/$E/.env
```

The last line must print `2`. Then redeploy (or `up -d --force-recreate web worker` as `deploy`) so the containers get the keys. List the keys: `GET /keys`, delete one: `DELETE /keys/<uid>`, both the same way with the master key.

- **The uids are fixed on purpose.** A key's value is HMAC-SHA256 of its uid with the master key (checked by the same test), so the same uid under the same master key gives the same value again.
- **After `staging-reset`** the keys are gone with the Meilisearch volume: until they are created again, **search answers 403 while `/api/health` still says `ok`** (it only asks Meilisearch's `/health`) and the worker's sync jobs fail and retry. Run the two `docker exec … curl` commands again with `>/dev/null` in place of the `| sed … | tee …` part (the values are the same, the `.env` lines stay); nothing needs a restart. Not automated in `deploy.sh`.
- **A changed master key** invalidates both keys: create them again and replace the two `.env` lines.
- **Check on a server** (prints `search 200 settings 403`):
  ```
  sudo docker exec horeca-$E-web-1 node -e 'const h={Authorization:"Bearer "+process.env.MEILI_API_KEY,"Content-Type":"application/json"};const u=process.env.MEILI_HOST+"/indexes/products/";Promise.all([fetch(u+"search",{method:"POST",headers:h,body:"{}"}),fetch(u+"settings",{method:"PATCH",headers:h,body:"{}"})]).then(r=>console.log("search",r[0].status,"settings",r[1].status))'
  ```

### Laptop fallback (demo, D14-AB1)
If the server or the network fails during the demo, the **same image as production** runs on one computer with `deploy/compose.yml` and the generated seed (no scraped products). Compose project `horeca-laptop`, its own volumes — the local dev services (`docker-compose.dev.yml`) and their data are not touched. Tested on 06.12.2026 (Windows, Git Bash, Docker Desktop; image of v0.24.0): health all `ok`, a card order paid on the hosted page, its pro-forma PDF and the e-mails in Mailpit. About 2 GB of memory; the image is ≈ 2 GB to pull. *Not tested without a network.*

Once (from the repository root, Git Bash):
```
cp deploy/env.laptop.example deploy/.env.laptop     # then replace every change-me-… (openssl rand -hex 16)
export MSYS_NO_PATHCONV=1                            # Git Bash only: keeps container paths such as /garage
export IMAGE_TAG=$(git rev-list -n 1 v0.24.0)        # the full SHA production runs (gh release list)
lc() { docker compose --project-name horeca-laptop --env-file deploy/.env.laptop -f deploy/compose.yml "$@"; }

lc --profile migrate pull
lc up --detach --wait postgres
lc up --detach meilisearch mailpit garage mock-services
lc run --rm -T migrate
COMPOSE_FILE=deploy/compose.yml COMPOSE_PROJECT_NAME=horeca-laptop ENV_FILE=deploy/.env.laptop scripts/garage-setup.sh
#   → put the two printed S3_* lines into deploy/.env.laptop (shown only once)
lc up --detach web worker
curl -s http://127.0.0.1:3101/api/health            # every check "ok"
docker run --rm --network horeca-laptop_default --env-file deploy/.env.laptop \
  ghcr.io/horeca-ai-dev/horeca-marketplace:$IMAGE_TAG node dist/seed.mjs
lc exec -T worker node dist/search-reindex.mjs       # in the worker container: it has the search key
```
The worker then needs about two minutes for the images, the seeded orders' PDFs and e-mails.

| What | Where |
|---|---|
| App | http://localhost:3101 — the demo accounts from "Demo accounts" with the README password (`APP_ENV=local`) |
| Hosted card page | http://127.0.0.1:3112/gateway/pay/… (no Nginx here; the checkout sends the browser there) |
| Mailpit | http://127.0.0.1:8126/_mail/ |

Afterwards and on the demo day (in a new shell, set `MSYS_NO_PATHCONV`, `IMAGE_TAG` and `lc` again): `lc stop` keeps the data · `lc start`, then the health check · newer image: new `IMAGE_TAG`, `lc --profile migrate pull`, `lc run --rm -T migrate`, `lc up --detach` · remove everything: `lc --profile migrate down --volumes` (laptop data only).

### GitHub setup (once)
Environment **`staging`** (Settings → Environments; deployment branches: `main` only) with these secrets:

| Secret | Value |
|---|---|
| `TS_OAUTH_CLIENT_ID`, `TS_AUDIENCE` | from the Tailscale federated-identity credential (identifiers, not sensitive) |
| `DEPLOY_HOST` | the server's Tailscale IP or MagicDNS name (never in the repo) |
| `DEPLOY_SSH_KEY` | private half of the **staging** deploy key (ed25519, no passphrase) — on the server it may run only `staging` and `staging-reset` |
| `DEPLOY_KNOWN_HOSTS` | the server's host-key line for `DEPLOY_HOST` (`ssh-keyscan`, fingerprint checked on the server) |
| `STAGING_BASIC_AUTH_USER`, `STAGING_BASIC_AUTH_PASS` | the staging Nginx basic-auth login (used by the smoke test) |

Environment **`production`** (deployment branches: `main` only; **required reviewers** = both team members — the approval gate; "prevent self-review" off, so either member can approve) with the same five deploy secret **names** as staging: `TS_OAUTH_CLIENT_ID`, `TS_AUDIENCE`, `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS` with the same values (same server; the federated credential's `environment:*` subject already covers it) and **its own `DEPLOY_SSH_KEY`** — the private half of the **production** deploy key, which may run only `production <sha>`. A secret of one Environment is visible only to the jobs that name that Environment, so the staging jobs never see the production key. No basic-auth secrets: the production smoke test needs none. The `release` job uses only the workflow token (`contents: write`); a tag-protection ruleset on `v*` would have to allow GitHub Actions.

GHCR: the image package `horeca-marketplace` is **public** (the server pulls without a login).

### One-time server setup (staging)
Done already: user `deploy` (docker group), `/opt/horeca/{staging,production,bin}`, `/var/backups/horeca`. Then, as an admin user:
1. Packages: `apt install curl apache2-utils` (curl for `deploy.sh`'s health wait, `htpasswd`).
2. Deploy files: copy `deploy/compose.yml` → `/opt/horeca/deploy/compose.yml`, `deploy/postgres/init/01-roles.sh` → `/opt/horeca/deploy/postgres/init/` (world-readable: the Postgres container reads it), `deploy.sh` + `backup.sh` → `/opt/horeca/bin/` (root:root, 755).
3. Secrets: `/opt/horeca/staging/.env` from `deploy/env.staging.example` with generated values (`chown deploy: … && chmod 600`); `/opt/horeca/staging` owned by `deploy` (lock, log, `deployed-sha`).
4. Deploy keys, **one per environment** (mentor review E1) — on a laptop, outside the repository: `ssh-keygen -t ed25519 -N '' -C horeca-ci-deploy-staging -f horeca-deploy-staging` and the same with `production`. Append both public keys to `~deploy/.ssh/authorized_keys`, each forced to the script **with its scope**:
   ```
   command="/opt/horeca/bin/deploy.sh --only staging",restrict ssh-ed25519 AAAA… horeca-ci-deploy-staging
   command="/opt/horeca/bin/deploy.sh --only production",restrict ssh-ed25519 AAAA… horeca-ci-deploy-production
   ```
   The private halves go into the `DEPLOY_SSH_KEY` secret of the GitHub Environment of the same name, then the files are deleted. What the job sends (`staging <sha>`) arrives as `$SSH_ORIGINAL_COMMAND`; `--only` comes from this file, so the key's holder cannot change it. `deploy.sh` refuses a request for the other environment and every SSH request of a line without `--only`. Check: `ssh -i horeca-deploy-staging deploy@<host> "production <40 hex>"` → `this SSH key may not deploy that environment`, exit 2.
5. Nginx: map → `conf.d`, site → `sites-available` (fill in the two Tailscale IPs) + symlink in `sites-enabled`; `htpasswd -c -B /etc/nginx/htpasswd/horeca-staging <user>` (root:www-data, 640). Because the site listens on the Tailscale address only, Nginx must be able to start before `tailscaled` is up at boot: `net.ipv4.ip_nonlocal_bind = 1` in `/etc/sysctl.d/` (then `sysctl --system`). `nginx -t && systemctl reload nginx`; `ss -ltnp | grep 8081` must show only the Tailscale address.
6. Backups: `/var/backups/horeca` owned by `deploy`; `deploy/cron.example` → `/etc/cron.d/horeca-backup` (production line stays commented until D5-A1).
   Meilisearch keys: after the first deploy (Meilisearch must be running), create the two scoped keys — "Meilisearch keys" above; until then the placeholders from the template keep Compose happy and search answers 403.
7. Garage (D5-A5, decision 013; per environment — production the same with `production` paths):
   1. `.env`: add `GARAGE_RPC_SECRET` (`openssl rand -hex 32`), `GARAGE_ADMIN_TOKEN` (any random string), the `S3_*` keys from `deploy/env.staging.example` with the **placeholder** key pair (Compose needs every key set, even to start Garage). Do this **before** copying the new `compose.yml`, or every `docker compose` call on it fails.
   2. Copy `deploy/garage/garage.toml` → `/opt/horeca/deploy/garage/garage.toml` (world-readable) and `scripts/garage-setup.sh` → `/opt/horeca/bin/` (root:root, 755).
   3. Start Garage (it stays **unhealthy** until the next step), then run the setup:
      ```
      sudo env COMPOSE_FILE=/opt/horeca/deploy/compose.yml COMPOSE_PROJECT_NAME=horeca-staging \
        ENV_FILE=/opt/horeca/staging/.env IMAGE_TAG="$(cat /opt/horeca/staging/deployed-sha)" \
        /opt/horeca/bin/garage-setup.sh
      ```
      It prints `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` once → replace the placeholders in `.env`, then redeploy (or `up -d --force-recreate web worker`) so web and worker get the real key.
   4. After `staging-reset` (which deletes Garage's volumes) repeat 3 — the key pair is new.
   5. The old `horeca-<env>_media` volume is no longer used; remove it with `docker volume rm` once you have checked it is empty.

### One-time server setup (production)
Same server and `deploy` user, **its own deploy key** (step 4 above) and its own Meilisearch keys ("Meilisearch keys" above, with `E=production`, after the first deploy); as an admin user:
1. Files: `deploy/restore-test.sh` → `/opt/horeca/bin/` (root:root, 755); re-copy `deploy.sh`, `backup.sh` and `compose.yml` (drift rule above). `/opt/horeca/production` owned by `deploy`.
2. Secrets: `/opt/horeca/production/.env` from `deploy/env.production.example` — **every secret new** (never staging's), placeholder S3 key pair for now; `chown deploy: … && chmod 600`.
3. Nginx: `deploy/nginx/horeca-production.conf.example` → `/etc/nginx/sites-available/horeca-production` (fill in the two Tailscale IPs, **no** `default_server`) + symlink; `htpasswd -c -B /etc/nginx/htpasswd/horeca-production-mail <user>` (root:www-data, 640); `nginx -t && systemctl reload nginx`.
4. First deploy (approve it in GitHub). Garage starts but stays unhealthy → health "degraded" (passes).
5. Garage: run the setup with `horeca-production` / `/opt/horeca/production/` (step 7.3 above), paste the key pair into `.env`, redeploy (re-run `deploy production`) or `up -d --force-recreate web worker` as `deploy`.
6. Backups: `deploy/cron.example` → `/etc/cron.d/horeca-backup`; run `sudo -u deploy /opt/horeca/bin/backup.sh production` once by hand.
7. Restore test (once, D5-A1): `sudo -u deploy /opt/horeca/bin/restore-test.sh "$(ls -t /var/backups/horeca/production/pre-deploy/*.dump | head -n1)"` → "all checks passed". The first pre-deploy dump is of an empty database — repeat with the dump of the second deploy (or a nightly one) so there are rows to compare.

### PDF probe (D5-A4) — can this image render our invoices?
`dist/pdf-probe.mjs` is a by-hand check, not a job: it starts the image's Chromium (Playwright's headless shell), renders a one-page A4 pro-forma sample — Schibsted Grotesk from our own files (inlined into the bundle as base64, so nothing is read from disk or the network; every request is blocked), `č ć š ž đ Č Ć Š Ž Đ`, amounts like `1.234,56 €`, the DESIGN.md colours — writes the PDF to `/tmp/horeca-pdf-probe.pdf` **inside the container** and prints **one JSON line**. It reads no configuration and touches neither the database nor Garage. Exit code 0 only if the PDF has one page and our font is embedded.

Run it **inside the running staging worker** (`exec`, not `run`), so the worker's own memory counts against `mem_limit` exactly as it will for the real invoice job (D13). On the server, as `deploy`:
```bash
docker compose -p horeca-staging exec -T worker node dist/pdf-probe.mjs
docker cp "$(docker compose -p horeca-staging ps -q worker)":/tmp/horeca-pdf-probe.pdf /tmp/horeca-pdf-probe.pdf
docker stats --no-stream "$(docker compose -p horeca-staging ps -q worker)"
```
Then copy `/tmp/horeca-pdf-probe.pdf` from the server to your machine (`scp`, over Tailscale) and **open it**: the diacritics, the typeface and the right-aligned amount columns are checked by eye.

Reading the JSON line:

| Field | Meaning |
|---|---|
| `ok`, `pages`, `fontEmbedded`, `fonts` | one page, and Schibsted Grotesk is inside the PDF. `fonts` naming DejaVu or Liberation instead means the fallback was used — a failure |
| `sizeBytes`, `durationMs`, `launchMs` | PDF size; whole run and the Chromium start alone |
| `memory.cgroupPeakBytes` / `cgroupLimitBytes` | **the numbers that decide:** the container's highest memory during the run (worker + probe + Chromium, sampled every 25 ms) against its `mem_limit` (768m = 805306368) |
| `memory.cgroupPeakSinceStartBytes` | the kernel's own high-water mark since the container started (exact, but not only this run) |
| `memory.chromiumRssPeakBytes`, `nodeRssPeakBytes` | per-process view; the Chromium sum counts shared pages several times, so it overstates |
| `blockedRequests`, `fontFacesLoaded` | should be `0` and `2` |

`docker stats` refreshes about once a second and the run takes about as long, so it shows the worker's level before / after rather than the peak — trust `cgroupPeakBytes`. If the container goes over the limit, the kernel kills a process in it (possibly the worker itself, which Docker then restarts): that is the signal to raise `WORKER_MEM_LIMIT` or switch to a PDF library **now**, not on D13.

Locally: `pnpm build:entries && node dist/pdf-probe.mjs ./probe.pdf` (needs `pnpm exec playwright install --only-shell chromium` once; `tsx src/pdf-probe.ts` does not work — the fonts are inlined by esbuild). The memory fields that come from the container are `null` outside one.

**Finding (28.11.2026, local run, Chromium 158):** our font is a *variable* font, and Chromium writes it into the PDF as **Type 3** fonts (each glyph as a drawing procedure) rather than as an embedded TrueType file. The text stays selectable and searchable and the file is self-contained, but some viewers render Type 3 text slightly less crisply on screen. If that shows in the staging PDF, D13-A1 should embed static instances (400 / 500 / 600 / 700) for the invoice instead.

## Server & infrastructure
| Environment | Where | Data |
|---|---|---|
| Local | Developer machines; services in Docker, app via `pnpm dev` | Seed |
| CI | GitHub runners, Testcontainers | Throw-away |
| Staging | Server, Compose project `horeca-staging`, behind basic auth | Seed, resettable (`deploy.sh staging-reset <sha>`) |
| Production | Server, Compose project `horeca-production` | Real |

- **Isolation:** staging and production have separate Compose projects, networks, volumes, `.env` files and Garage instances (each with its own bucket and key), plus `mem_limit` on every container. Each runs web, worker, mock-services, Postgres (with the job queue), Meilisearch, Garage and Mailpit.
- **mock-services (from D6):** one container per environment (app image, `node dist/mock-services.mjs`, ≈ 96m), web and worker reach it as `http://mock-services:4010`. One host port, `127.0.0.1:${MOCK_SERVICES_HOST_PORT}` (staging 3111, production 3112), exists only for our Nginx, which publishes **only the hosted card page** `/gateway/pay/{id}` (D11-A4): the payments API, the gateway admin page and the stock API are not public — reach the admin through an SSH tunnel to that port. It gets only its own keys (`SUPPLIER_API_KEY`, `PAYMENT_GATEWAY_API_KEY`, `PAYMENT_WEBHOOK_SECRET`) and its `MOCK_*` settings (no database URL, no storage key). Started by `deploy.sh` on every deploy and never waited for; its in-memory state restarts from the seed data each time.
- **Media storage (decision 013; on the server from D5):** one single-node Garage container per environment (≈ 128m, volumes for data + metadata), **internal only** — no `ports:` entry, nothing for the public proxy, Tailscale or Nginx; web and worker reach it by service name over the S3 API, and images / PDFs reach browsers only through our media and download route handlers (login required, `Cache-Control: private`). Set up once per environment with `scripts/garage-setup.sh`. Our Nginx routes only `/gateway/pay/{id}` (the hosted card page) to `mock-services`; the gateway's admin page (its own basic auth) is not public. The Mailpit UI is served by our Nginx at `/_mail/` behind basic auth (shown on screen in the demo — no SSH tunnel needed).
- **Domains & traffic:** `horeca.bogdandelic.online` (production) and `staging.horeca.bogdandelic.online` — A records at Namecheap pointing to the friend's public server, which terminates TLS (certbot) and forwards over **Tailscale** to our server (`proxy_pass http://<SERVER_TAILSCALE_IP>:8081` for both domains). It must pass `X-Forwarded-For`, `X-Forwarded-Proto: https` and the host, allow ≈ 20 MB uploads and slightly longer timeouts.
- **Our Nginx (on the server, listening on the Tailscale address only, port `8081`):** one site per environment on the same address:port, told apart by `server_name` → `127.0.0.1:3102` (prod) / `127.0.0.1:3101` (staging) — host ports 3000/3001 are taken on the server; `auth_basic` on staging; `set_real_ip_from` = friend's Tailscale IP; `X-Forwarded-Proto` passed through unchanged; `client_max_body_size` ≈ 20 MB.
- **⚠️ Ports:** every `ports:` entry starts with `127.0.0.1:` (e.g. `127.0.0.1:3102:3000` prod, `127.0.0.1:3101:3000` staging; Mailpit UI `127.0.0.1:8127` / `127.0.0.1:8126`, mock-services `127.0.0.1:3112` / `127.0.0.1:3111` — set by `WEB_PORT` / `MAILPIT_UI_PORT` / `MOCK_SERVICES_HOST_PORT` in each `.env`). The short form `"3000:3000"` binds to all interfaces, and Docker's iptables rules are evaluated **before ufw** — the port becomes public even though ufw "blocks" it. Postgres and Meilisearch have **no** `ports:` entry on the server.
- **Hardening:** the server has **no public IP** — it is reachable only from its local network and through Tailscale — and **no active host firewall**. So nothing relies on a firewall: every HoReCa port is bound explicitly, containers to `127.0.0.1` and our Nginx to the Tailscale address (`<SERVER_TAILSCALE_IP>:8081`); Postgres and Meilisearch publish no port at all. SSH keys only, no root or password login; automatic OS security updates; the `deploy` user only runs `deploy.sh`.
- **Other services on the server** (it is shared) are outside this project: their ports, exposure and updates are not managed or covered here.
- **Health:** Docker healthchecks; `/api/health` = Postgres + migration version (gates deploys: database down or migrations behind the image → 503; a database *ahead* of the image, i.e. after a rollback, is only degraded); Meilisearch, Garage, Mailpit, the worker and mock-services reported as degraded (worker: oldest waiting pg-boss job older than 5 min; mock-services: its `GET /health`).
- **Backups:** nightly `pg_dump` of production plus one before every production deploy, and a nightly **object-level copy of the production bucket through the S3 API** (`rclone copy` in the one-off `media-backup` container, `rclone/rclone:1.75.2`, configured only through environment variables → `/var/backups/horeca/production/media/`; restore = copy back through the S3 API), stored on the server; keep 7 nightly + 5 pre-deploy dumps. The media copy uses **`copy`, not `sync`**: an object deleted from the bucket (by a bug or by mistake) stays in the backup — the trade-off is that the backup only grows and keeps objects the app deleted on purpose, which is fine at our size (a few hundred images and PDFs). Pre-deploy dumps live in `/var/backups/horeca/production/pre-deploy/` (newest 5), nightly ones in `…/nightly/` (newest 7). **Restore test:** `deploy/restore-test.sh <dump>` restores a dump into a throwaway container (our init script, no network) and checks logins, grants, RLS policies, the pg-boss schema and row counts — run once for D5-A1 and after any change to the init script or the dump command; restored waiting jobs run again, which is harmless with Mailpit. Meilisearch is rebuilt with `pnpm search:reindex`; staging is not backed up.
- **Database logins:** three roles per environment, created by the Postgres init script — `horeca_owner` (non-superuser owner, migrations), `horeca_app` (web), `horeca_worker` (worker); passwords in the server's `.env` files, never in Git.
- **Secrets:** runtime secrets in `/opt/horeca/staging/.env` / `/opt/horeca/production/.env` on the server (mode `600`, owned by `deploy`); CI secrets (SSH key, GHCR token if the image package is private) in GitHub Environments, next to the non-sensitive Tailscale federated-identity values `TS_OAUTH_CLIENT_ID` and `TS_AUDIENCE` (there is no Tailscale client secret).
- **Monitoring:** pino JSON logs with Docker log rotation; `/api/health`. (Sentry, an uptime monitor and an admin Jobs page are on the "after the project" list.)
- **Images:** `deploy.sh` prunes old images, keeping the last five SHAs.
- **E-mail:** SMTP to Mailpit in every environment — demo e-mails never leave the server; no provider, no SPF/DKIM.

## Key design decisions (rejected alternatives in brackets)
- Next.js full-stack monolith with framework-free domain layer *(Django — admin for free, but two languages and incompatible tooling; Next.js + NestJS — extra boilerplate)*
- Drizzle *(Prisma — weak for JSONB and full-text queries)*
- Meilisearch behind `searchProducts()` *(Postgres FTS + trigram — weaker typo tolerance)*
- Better Auth with organizations *(Auth.js — no organizations; Clerk — external user data)*
- Server Actions + Server Components *(REST route handlers, tRPC — extra layer)*
- pg-boss, jobs enqueued in the same transaction *(Redis + BullMQ — a job could be lost if Redis is down at checkout; 2–4 extra containers; caching not needed for a demo catalogue)*
- Playwright HTML → PDF in the worker *(react-pdf, WeasyPrint)*
- Separate buyer and supplier organizations per company, one login *(one organization with buy/sell capabilities — doubles the permission matrix)*
- Platform admin as an organization type *(user-level admin flag)*
- Trunk-based with rebase-merge *(GitFlow; squash merge — loses per-member commits)*
- Approval-gated production deploys + automatic release tags *(tag-triggered deploys)*
- SSH deploy *(self-hosted GitHub runner)*
- On-server backups only *(off-server copy — accepted risk)*
- Public repo in a free GitHub organization *(private repo — needs a paid plan for rulesets and environment approvals; self-hosted Gitea — mentors could not see it, CI would run on the production server, no approval gate)*
- Deploy through Tailscale's GitHub Action *(self-hosted runner; server pulling new versions — breaks the approval and rollback flow)*
- Media in S3-compatible object storage — self-hosted Garage per environment, internal only, uploads and downloads through the app, 3 WebP sizes with `srcset` (decision 013, replaces decision J) *(Docker volume — not object storage, harder to move; MinIO — archived in April 2026; a cloud bucket now — external account and card, possible later by configuration only; presigned direct browser uploads now — need a public storage endpoint and CORS, not needed for the demo)*
- Mailpit for all e-mail *(Resend — the brief needs no real e-mail; seeded addresses cannot receive mail)*
- Manual rollback with a pre-deploy dump *(automatic rollback — requires every migration to be backward-compatible)*
- Normal invoice number sequence *(gapless numbering — a pro-forma has no legal numbering requirement; it serialises all checkouts)*
- Three purchase modes chosen **per supplier group** — direct under a contract, platform by card, request a contract (decision 012) *(mode per whole order — forces buyers to split carts; buyers pay the platform only — mentors decided against it)*
- Keep `order_payments` + `app.recompute_order()`; the worker inserts receipts / refunds from gateway events *(dropping them — throws away tested logic; manual "record buyer payment" screen — receipts now come from the gateway)*
- Payment callbacks verified and enqueued by the web, processed by the worker *(processing in the web container — no actor context there)*
- One `mock-services` app for gateway + stock API, fourth entry point of the image *(two separate mock services — 3–4 h more infrastructure)*
- Gateway depth in steps: success / declined / forged / replayed before G3, 3-D Secure and other cards after *(full depth before G3 — time)*
- Suppliers onboarded by the admin; buyer-only registration *(self-registration + approval queue — the mentors want a list of collaborating companies, added by the admin)*
- Stock only from the supplier API, cached every 5 min *(stock in CSV — mentors' decision: CSV is for product data only)*
- One pro-forma per order for the **platform part**, issued by the platform *(one per sub-order — buyer pays several times; including direct sub-orders — the platform does not invoice those)*
- Half-up rounding, VAT per line, commission once per sub-order on net, rates in basis points *(half-even; VAT on totals; commission per line)*
- Supplier-owned listings + optional GTIN *(shared master catalogue with offers)*
- Typed attribute definitions inherited down an `ltree` tree, values in JSONB *(EAV; table per category)*
- Page addresses in Montenegrin (D18-A2): `/prijava`, `/kupac/korpa`, `/dobavljac/porudzbine`, `/admin/provizija` … — the route folders in `src/app` carry these names; query parameters, `/api/*`, `/media/*`, `/gateway/*` and `/dev/*` stay English. The English addresses used before answer with a permanent redirect (308, query string kept) from one table, `src/lib/routes/legacy-redirects.ts` (wired in `next.config.ts`), so sent e-mails, bookmarks and a card payment in flight still land *(next-intl localized pathnames — need a `[locale]` segment and next-intl's own middleware, which this single-locale setup does not have)*
- RLS as second layer with three database roles *(one app role with a "system mode" switch)*

Full ADRs: [`docs/decisions/`](docs/decisions/).

### Rate limits

Better Auth's built-in limiter (no Redis; one web container, so its memory store is enough), **on in staging and production, off for local work** (`APP_ENV`; the startup log line `auth ready` says which). Counted **per client IP**, read from `X-Real-IP` — Nginx must set it (`deploy/nginx/*.conf.example`), or everybody shares one counter. Over the limit: `429` with `X-Retry-After`.

| What | Limit | Source |
|---|---|---|
| Sign-in (`/sign-in/email`) | 5 per minute per IP | our one rule (`customRules` in `src/server/auth/auth.ts`, APPLIED.md §9.7) |
| Other sign-in / sign-up paths, password change | 3 per 10 s per IP | Better Auth default |
| Password-reset request (`/request-password-reset`) | 3 per minute per IP — none per address | Better Auth default |
| Every other auth endpoint | 100 per 10 s per IP | Better Auth default |
| CSV import | one unfinished import per supplier | database rule (`CSV_IMPORT_IN_PROGRESS`) |

Tests: `tests/integration/rate-limit.test.ts` (sign-in, reset request, on/off per `APP_ENV`). Checked live on staging 05.12.2026: five wrong sign-ins → 401, the sixth → 429.

### Security headers

Set by the app itself, so they are the same in local, staging and production and need no server file (our Nginx adds none — a header there would also land on Mailpit and the gateway's card page, which send their own). Source: `src/lib/security/headers.ts`.

| Header | Value | Set in |
|---|---|---|
| `Content-Security-Policy` | `default-src 'self'`; scripts only with the request's **nonce** (+ `'strict-dynamic'`); `style-src 'self' 'unsafe-inline'`; `img-src 'self' data:`; `font-src` / `connect-src` / `base-uri` / `form-action` `'self'`; `object-src 'none'`; `frame-ancestors 'none'` | `src/proxy.ts`, pages only (not `/api`, `/media`, static files) |
| `X-Content-Type-Options` | `nosniff` | `next.config.ts`, every response |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | same |
| `X-Frame-Options` | `DENY` | same |
| `Permissions-Policy` | camera, microphone, geolocation, payment, usb off | same |

- **Nonce:** the proxy creates one per request and puts the policy on the request as well; Next.js reads it there and adds the nonce to its own scripts. This only works because every page is rendered per request. Next's built-in global error page is the one prerendered document: it shows, but its scripts are blocked.
- **`'unsafe-inline'` for styles** is deliberate: we render `style` attributes and Radix injects `<style>` elements; a nonce does not cover attributes.
- **`next dev` only:** `'unsafe-eval'` and `ws:` are added (React's debugging aids, hot reload). A production build never has them.
- **No HSTS (`Strict-Transport-Security`):** TLS ends at an external proxy we do not control. With HSTS, a lapsed certificate there would lock browsers out with no way to continue. That proxy already redirects http to https.
- **Check:** `curl -sI http://localhost:3000/prijava` shows the five headers and no `X-Powered-By`; the browser console shows no "Content Security Policy" message on any screen. A new external origin (script, image, font, API) needs a change in `headers.ts` first.

## Known limitations *(keep honest; update before the demo)*
- No HSTS header: TLS ends at an external proxy we do not control (Server & infrastructure → Security headers).
- Deploy keys (mentor review E1): each environment has its own SSH key and `deploy.sh` refuses the other environment, but both keys log in as the same Unix user `deploy` (docker group) — the separation is that script's check, not the operating system's. The **Tailscale identity is shared**: both deploy jobs join as `tag:ci` through one federated credential (`environment:*`) and both must reach the same server on `tcp:22`, so a tag per environment would separate nothing on the network. Two credentials with exact `environment:staging` / `environment:production` subjects would only stop a newly created GitHub Environment from joining the tailnet — not done.
- After a `staging-reset` search answers 403 until the two Meilisearch keys are created again by hand, and `/api/health` does not show it (Deployment → Meilisearch keys).
- No real payments, payouts or licensing; **holding third-party funds is a regulated activity** and needs legal review before any real launch.
- No fiscalization (Montenegrin Tax Administration); VAT rates and PIB rules are configuration and must be verified before real use.
- Single currency (EUR); Montenegrin UI only (English only if time allows).
- VAT on the platform commission is not modelled.
- The card gateway and the supplier APIs are **mocks** (test cards only; in-memory state reset on restart). The gateway's outcomes are six fixed test cards ("Mock card gateway: test cards and outcomes"); the app records why a card was declined (D16-B1) and the buyer's return page, confirmation page and order panel say it (D16-A1). The return page cannot tell an open 3-D Secure challenge or a bank that still works from a payment the buyer left (the gateway's `step` is not stored): opened by hand it says "not paid" and „Platite" leads back to the same payment.
- The timeout card's 10 s wait is a timer **in the memory** of `mock-services`: a restart (so a deploy) inside those 10 s loses it together with the payment, the `payment.failed` event never comes, and our payment attempt stays open ("processing") until the buyer presses „Platite ponovo“ or the app's 30-minute payment expiry cancels the card part. „Platite ponovo“ after any restart of `mock-services` starts a NEW attempt: the restarted gateway no longer knows the old payment and answers the attempt's Idempotency-Key with a fresh one, which our attempt could never be matched to (issue 271).
- Stock is cached every 5 minutes; a badge may be up to 5 minutes old (the checkout re-checks it).
- Refunds happen only by cancelling a paid platform sub-order before shipping; there is no separate admin refund action.
- Direct-mode commission is netted against platform payouts and charged at order placement — **to confirm with the mentors**.
- A new supplier's set-password link stays in Mailpit; the admin hands it over.
- Product data is scraped from two real Montenegrin suppliers into a private, uncommitted seed; **production uses fictional supplier names and closed registration** unless the companies agree.
- Volume tiers and buyer-specific prices (S1, ADR 017) apply on the product page, in the cart, the checkout and the order lines only. The **catalogue tiles, the price filter and the sort use the base price** (the search index is the same for every buyer), so a tile can show more than the buyer will pay; „Vaša cijena“ and the tier list are on the product page, the price source („Vaša cijena“ / „Količinska cijena“) on the cart page. The **checkout lines and the placed order show the unit price but not its source** (`order_lines.price_source` is stored, no screen reads it yet). A tier is chosen by one cart line's quantity, not by the cart total. A buyer price can only be given to a buyer with an active contract; it is never edited (delete + create).
- Requests for quote (S5, ADR 019): **one item per request**, in free text (not a catalogue product, so no stock check); a request is sent to 1–5 suppliers named at once — nobody can be invited later; a quote is **never edited or withdrawn**, and a request cannot be reopened; **no e-mails** (the supplier sees a new request in its inbox, the buyer sees quotes on the request's page); the admin has no RFQ screen (the platform's read exists). A quote accepted by card whose payment then expires leaves the request closed with a cancelled order: the buyer sends a new request.
- Product compare (S2): up to 4 products, selected per browser tab (sessionStorage — a product opened in a new tab starts with an empty selection); the table shows the price for one unit (an own price, else the base price), not the volume tiers. **Ponude drugih dobavljača za isti GTIN nisu izgrađene (seed nema GTIN).** — "also offered by another supplier" (same GTIN) is not built: no seed product has a GTIN, and it needs a domain read first.
- AI features (S3 / S4): without an Anthropic key with credit they run on **Groq's `openai/gpt-oss-120b`** (ADR 018). The attribute suggestions (S3) were evaluated **once**, on 11.12.2026, on our own set of 15 cases: 15 / 15 correct, 64 / 64 fields, 0 failed calls, 0.51 US cents (`docs/ai-evaluation.md`) — one run on a small set, not a measure of the model in general; the natural-language search (S4) is not evaluated. **Groq's free plan rate-limits calls in quick succession** (the first evaluation run got 429 from the 9th call; the runner now waits 10 s between calls), so in the demo several AI actions in a row may fall back to the plain search / manual entry. Neither feature has an E2E test (CI never calls a model). Groq's prices in `pricing.ts` are to **verify**.
- Buyers cannot be suspended. Suppliers have no suspend / reinstate action in the MVP either (the matrix rows `supplier.suspend` / `.reinstate` exist, the services do not). A supplier's status can only be changed in the database, and then nothing enqueues the supplier's search sync: its products leave (or come back to) the index at the nightly reindex (03:00). The sync job itself is ready (`enqueueSupplierSearchSync`); a future suspend service calls it in the same transaction.
- Categories (D14-A3): a deactivated category hides only itself and its sub-categories from the category tree, the pickers and the category filter; **its products stay visible in search and on their pages and can still be ordered**, and their supplier can still edit them. It only takes no new product, no product moved in and no draft activated. A category that has products (in any status) cannot get a sub-category. No move, no delete, no attribute editor (attribute definitions come from the seed).
- E-mails go only to the Mailpit inbox (no real delivery).
- Password reset: the request is limited per IP (3 per minute, Better Auth's default), not per address, so somebody with many IPs can still send many reset e-mails to a known address; the reset mail is built by the worker and a retry after a crash can send it twice. A request for an existing account takes about 10 ms longer than one for an unknown address (two more database writes; no SMTP in the request).
- CSV import (`POST /api/csv-imports`, D6-B2a): the file is stored **before** the database row, like an image, so a crash between the two leaves an orphaned object; a cancelled or failed import keeps its file in the bucket (nothing sweeps them yet). The 10-uploads-per-hour limit of the permission matrix is not implemented (no Redis); the one-active-import rule is. If the user who uploaded a file has left the company before the validation job runs, the import stays `uploaded` until the 30-minute recovery marks it failed.
- CSV import, second half (D6-B2b): the whole import runs in ONE transaction through the product services — all or nothing, and the search sync that D7 adds to those services applies to imports — but it is not fast: about 24 ms per new and 36 ms per changed row (measured on the local database), so a file of 5,000 rows takes a few minutes, a usual one seconds. An import that is already `importing` cannot be cancelled. Products are never moved between categories by an import, and an archived product is not restored by one: such rows are reported.
- CSV downloads (D6-B2c): the error export is rebuilt from the stored file against the category as it is NOW (so a changed attribute can add or remove a line), and rows that were valid but not imported appear in it only through the import's own report (at most 1,000 lines). Every cell of both downloads that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a `'` in front — a legitimate `-12` comes back as `'-12` in the error file.
- Product image upload (`POST /api/products/{id}/images`) stores the original **before** the database row (no storage call inside a transaction). A crash between the two leaves an orphaned object in the bucket; nothing sweeps those yet. The 60-uploads-per-hour limit of the permission matrix is not implemented (no Redis).
- The image job (`image.resize`, sharp) does not enlarge a small original: a 400 px picture gives a 320 px file and then `640.webp` / `1280.webp` that are also 400 px wide (the row's `width` / `height` hold the original's size). Pictures over 40 megapixels or that sharp cannot read become `failed`; there is no "try again" action — the supplier uploads the picture again.
- The generated seed products have **generated placeholder images** (one abstract pattern per category, D10-A4), not photos. A seed product whose images a supplier deleted ALL of gets a placeholder again on the next seed run (nothing remembers that it had one).
- The pro-forma covers only the platform part; direct sub-orders are invoiced by the supplier outside the platform. After a cancellation the stored PDF keeps the original total; the order page shows the amount due.
- The public proxy (friend's server) terminates HTTPS and could see traffic; fine for a demo with fake data, not for real customers. If that server is down, the site is down.
- Media files (images, PDFs) live in a single-node Garage on the same server (replication factor 1) — no redundancy beyond the nightly S3 copy; moving them to an external S3 provider is a configuration change plus one `rclone sync` (decision 013).
- Backups are stored on the same server — a disk failure loses data and backups together.
- Staging and production share one server — a server outage takes down both.
- Members page (S7-A1, ADR 020): buyers and suppliers only (`/kupac/firma/clanovi`, `/dobavljac/firma/clanovi`). The **platform organization has no members page** — the permission exists (`member.invite`: Po), but an invited platform member would get admin access, so the screen was left out on purpose. An expired invitation cannot be sent again: the owner cancels it and invites the person again. The invitation E2E test stops at cancelling; accepting (set password, sign in) is tested by hand, because an active member cannot be removed.
- Members (S7-B1, ADR 020): an **active member cannot be removed** (the stretch row `member.remove` is not built), and a person who already has an account cannot be invited into a second company (409 `EMAIL_TAKEN`: one person = one company). Invitations go through our domain, not Better Auth's invitation endpoints; accepting = setting the password on the reset page.
- Request for quote (S5, ADR 019): **one free-text item per RFQ**, 1–5 suppliers chosen when it is sent (none added later); a quote is never edited or withdrawn; **no e-mails** for new RFQs or quotes (the supplier sees its inbox, the buyer its RFQ). A quote of a supplier suspended after it quoted can still be accepted. The order an accepted quote places is not sent to the supplier's order API (its line is no catalogue product; the quote is the supplier's commitment) and has no stock check. No E2E test for RFQs.
- *(Add every stretch feature not finished by the feature freeze.)*

## Working with Claude
Rules are in [`CLAUDE.md`](CLAUDE.md): spec first, every change through a PR with green CI, never paste secrets, both members must explain all code.

## Team
| Member | Focus |
|---|---|
| @BogdanD3 | Infrastructure, CI/CD, database operations, frontend |
| @MarkoBojich | Domain layer, database schema & migrations, background jobs, seed data, E2E test suites |

## License
Educational project — add a licence if you publish the repository.
