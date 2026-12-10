---
paths:
  - "package.json"
  - "scripts/**"
  - "tools/**"
  - "deploy/**"
  - ".github/**"
  - "Dockerfile"
  - "src/server/invoices/**"
---

# Less frequent commands

Moved word for word from `CLAUDE.md` → Commands (MR-G2); the everyday ones stay there. Keep both lists accurate — update them in the same PR that changes a command.

```
scripts/garage-setup.sh  # once per Garage volume: layout, bucket horeca-media, app key (printed once → .env); safe to repeat
pnpm db:generate         # new migration from the Drizzle schema (add the new tables' grants by hand)
pnpm auth:generate       # regenerate the Better Auth tables after changing its config
pnpm build:entries       # bundle worker + migrate + seed + search-reindex + mock-services + pdf-probe into dist/ (the Docker image runs these)
node dist/pdf-probe.mjs [out.pdf]   # D5-A4: test PDF from Chromium + our font, one JSON line (after build:entries; on staging: README → "PDF probe")
docker build -t horeca:local .   # the one image: web (default), worker, migrate, mock-services — see README → CI/CD
pnpm format              # Prettier (format:check in CI)
pnpm test:rls            # RLS policies: real migrations on a throwaway database + docs/decisions-9-11/tests/rls_tests.sql via psql (needs the Compose postgres and .env)
pnpm test:e2e            # Playwright, against an ALREADY RUNNING app (E2E_BASE_URL, default localhost:3000; places real orders) — README → Testing
pnpm search:reindex      # rebuild Meilisearch from Postgres
pnpm samples:csv         # regenerate the sample import CSVs in docs/samples/csv/ from the seed products
pnpm invoice:preview [out.html]   # D13-A1: the fixture pro-forma as one HTML file (default: the system temp dir, /tmp/horeca-invoice-preview.html) — open in Chromium, print preview
pnpm ai:eval [--max-cases N] [--max-cents N] [--write]   # D17-A2: the 15-case AI attribute evaluation against the REAL Claude API (costs money; needs ANTHROPIC_API_KEY + the production ANTHROPIC_MODEL in .env, or the Groq pair without them — ADR 018; never in CI) — --write saves docs/ai-evaluation.md; README → Testing → AI evaluation
pnpm exec tsx tools/scraper/cli.ts --contact you@example.com   # D11-A3 scraper: ~40 products each from two shops → .seed-private/scraped/ (never committed; tools/scraper/README.md)
pnpm exec tsx tools/scraper/cli.ts --contact you@example.com --images-only   # issue 313: only the missing product images of the existing JSON → .seed-private/scraped/images/ (local and staging only, never production)
pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com [--sku GO-1001,…] [--candidates] [--list <Commons category URL>]   # issue 313: shop or Wikimedia Commons photo per generated SKU from tools/scraper/sku-images.tsv → .seed-private/images/ + contact-sheet.html (local and staging only; Commons photos need credit before public use)
SMOKE_BASE_URL=… SMOKE_BASIC_AUTH_USER=… SMOKE_BASIC_AUTH_PASS=… scripts/smoke-g0.sh   # G0 smoke test (CI runs it after each staging deploy)
SMOKE_BASE_URL=https://horeca.bogdandelic.online scripts/smoke-production.sh   # read-only production smoke (CI, after each production deploy)
scripts/next-version.sh <sha>   # next release tag from the Conventional Commits (CI release job)
deploy/restore-test.sh <dump>   # restore a pg_dump into a throwaway Postgres and check it (server: /opt/horeca/bin, as deploy)
```
