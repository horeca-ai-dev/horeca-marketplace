---
paths:
  - "src/server/jobs/**"
  - "src/server/search/**"
  - "src/server/email/**"
  - "src/server/storage/**"
  - "src/server/payments/**"
  - "src/server/suppliers/**"
  - "src/server/http/**"
  - "src/server/checkout/**"
  - "src/server/csv/**"
  - "src/app/api/**"
  - "src/worker.ts"
  - "src/mock-services.ts"
  - "src/mock-services/**"
---

# Jobs and integrations — route handlers, side effects, search

Moved word for word from `CLAUDE.md` (MR-G2); the numbers are CLAUDE.md's architecture-rule numbers. Claude loads this file when it reads or edits a matching file.

5. **Route handlers only for:** Better Auth (`/api/auth/[...all]`), image and CSV upload, the **CSV template and import-error downloads** (`/api/csv-templates/{categoryId}`, `/api/csv-imports/{id}/errors`; login required, cells neutralised against formula injection), media serving (`/media/...`, login required), PDF download, `/api/health`, and the **payment callback** — which only **verifies** the HMAC signature (raw body, constant time, timestamp tolerance) and **enqueues one job** (`payment.event`, ids only), then answers 200 (500 if the job could not be enqueued, so the gateway retries); it reads no table — our `payments` row always exists before the gateway knows its reference, and the worker checks the payment (decided 03.12.2026, D11-B2); all processing happens in the worker. The mock gateway (`/gateway/…`: hosted card page, `POST /payments`, `GET /payments/{id}`, refunds, its admin page behind basic auth; only the hosted page `/gateway/pay/{id}` is public) and the supplier stock API (`/suppliers/{id}/stock`, `/suppliers/{id}/orders`) live in the separate **`mock-services`** app, not in our Next.js routes. Nothing else gets an HTTP endpoint without discussion.
11. **Side effects run as jobs.** E-mails, search index updates, PDFs and image sizes are pg-boss jobs **enqueued inside the same transaction** (`enqueue(tx, …)`), so they exist exactly when the data commits. Job processors are idempotent (safe to run twice). **Payloads carry IDs only; every processor re-reads and re-checks state** — the pg-boss tables have no RLS and `horeca_app` can enqueue any job type, so a payload is untrusted input. pg-boss: its schema is installed and its queues created by the **migrate** container (owner); web and worker start with `migrate: false` (web also without supervision and scheduling); `enqueue(tx, …)` runs inside the Drizzle transaction. **No external call inside a transaction** (e-mail, Meilisearch, PDF, storage (S3), gateway, supplier API). In a **web request** only two external calls are allowed, each with a **2–3 s timeout**: the per-supplier **stock check** before the checkout transaction, and **`PaymentProvider.createPayment`** after it commits. Everything else (e-mail, search sync, PDF, submission to the supplier API, payment events) runs as a job.
12. **Search only through `searchProducts()`.** Postgres is the source of truth. Meilisearch holds only visible products (approved supplier, active, not deleted); results are re-fetched from Postgres by ID. **Supplier and admin dashboards never query Meilisearch.**

Security rules for this area, moved word for word from `CLAUDE.md` → Security rules (MR-G2):

- Uploads go through the app (route handler): verify file type by **magic bytes**, enforce size limits (images 5 MB). Stored file names are random and never reused. Media is served only to logged-in users.
- CSV exports escape cells starting with `=`, `+`, `-`, `@` (formula injection).
- **No card data in our app, database or logs** — card numbers are entered only on the mock gateway's hosted page (fixed banner "TEST — do not enter a real card"; only documented test numbers accepted; numbers never logged or stored). Payment callbacks: verify the HMAC in constant time, dedupe by event ID, check amount and currency.
