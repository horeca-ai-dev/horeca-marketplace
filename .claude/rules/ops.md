---
paths:
  - "deploy/**"
  - ".github/**"
  - "Dockerfile"
  - "docker-compose*.yml"
  - "scripts/**"
  - "src/server/health.ts"
  - "src/app/api/health/**"
---

# Infrastructure rules

Moved word for word from `CLAUDE.md` → Infrastructure rules (MR-G2). Claude loads this file when it reads or edits a matching file.

- **Traffic path:** internet → friend's public proxy (TLS, certbot) → Tailscale → our Nginx (listens on the Tailscale address only, port `8081`; both environments split by `server_name`) → app on `127.0.0.1` (staging `3101`, production `3102` — `WEB_PORT`). Our Nginx trusts `X-Forwarded-For` only from the friend's Tailscale IP (`set_real_ip_from`) and passes `X-Forwarded-Proto: https` through unchanged — never overwrite it, or auth cookies break.
- **Media storage (decision 013):** product images and invoice PDFs live in **Garage** (S3-compatible), one single-node container per environment (local, staging, production), one bucket `horeca-media` and one app key (read/write on that bucket only) per environment, shared by web and worker. The app uses **only the S3 API** — no code reads or writes media on the file system. **Garage is internal:** no `ports:` entry on the server (locally only `127.0.0.1:3900`), nothing for the public proxy, Tailscale or Nginx; uploads and downloads go through our route handlers. Garage's `rpc_secret` / `admin_token` come from the environment's `.env`, never from git; Garage commands are checked against the pinned 2.x docs / `--help`. Backups are an object-level copy through the S3 API. Media responses use `Cache-Control: private` (never cacheable by a proxy).
- **Every Docker `ports:` entry starts with `127.0.0.1:`.** `"3000:3000"` binds to all interfaces and bypasses the host firewall (ufw). Postgres and Meilisearch get **no** `ports:` entry on the server.
- **No Redis:** the job queue (pg-boss) lives in PostgreSQL; there is no application cache.
- **Health:** deploys are gated on Postgres + migration version only; Meilisearch, Mailpit, Garage (storage), the worker and `mock-services` (its `GET /health`, 2 s timeout) are reported as degraded, not blocking — `/api/health` still answers 200. The staging smoke test (`scripts/smoke-g0.sh`) fails on "degraded", except when only `mock-services` is not ok (a warning). The worker counts as degraded when the oldest waiting pg-boss job is older than 5 minutes (no heartbeat store). `deploy.sh` prunes old images (keeps the last five SHAs).
- **Staging and production are fully separate** (Compose projects, networks, database volumes, Garage instances with their buckets and keys, other keys). Staging never receives production data.
- **Keys per environment (MR-E1):** each GitHub Environment has its own deploy SSH key, forced on the server to `deploy.sh --only <env>` — never add an `authorized_keys` line without `--only`. The Meilisearch **master key stays in the Meilisearch container**: web gets `MEILI_SEARCH_KEY` (search only), the worker `MEILI_WORKER_KEY` (documents + settings), both as `MEILI_API_KEY` (README → Meilisearch keys). A new Meilisearch call needs its action added to the key, the README table and `tests/integration/search-keys.test.ts`.
- Playwright/Chromium runs **only in the worker** (in the app; the E2E tests drive a browser from outside it).
- Docker log rotation is always configured (`max-size`, `max-file`).
- **`mock-services`** (mock card gateway + supplier stock API) is the **fourth entry point** of the same image (web, worker, migrate, mock-services), its own container per environment, state in memory seeded on start. Its one host port (`127.0.0.1`, `MOCK_SERVICES_HOST_PORT`: staging 3111, production 3112) is for our Nginx, which routes **only** `/gateway/pay/{id}` (regex location with the gateway's id rule) to it — the payments API, the admin page (basic auth, reached through an SSH tunnel) and the stock API are never public.
