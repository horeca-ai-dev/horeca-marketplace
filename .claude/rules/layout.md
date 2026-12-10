---
paths:
  - "src/**"
  - "messages/**"
---

# Project layout

Moved word for word from `CLAUDE.md` → Project layout (MR-G2). Claude loads this file when it reads or edits a matching file.

```
src/
  app/              # Next.js routes & UI: (public)/, kupac/ (buyer), dobavljac/ (supplier), admin/, api/
  components/       # ui/ (shadcn primitives on our tokens + Icon), domain/ (shell/, ProductCard, MoneyText…)
  i18n/             # next-intl: config.ts (locale sr-Latn-ME, time zone), request.ts, typed message keys
  server/
    domain/         # services, policy, money, state machines — FRAMEWORK-FREE
    db/             # Drizzle schema, migrations, withTx(), scoped query helpers
    jobs/           # pg-boss queues and processors; enqueue(tx, …)
    search/         # Meilisearch client + searchProducts()
    email/          # sendEmail() adapter (SMTP) + React Email templates
    storage/        # put / get / delete / head / list via the S3 API (the only place that touches media)
    ai/             # stretch S3 / S4: the AI client (Claude; Groq as the fallback, ADR 018), its limits, attribute suggestions, NL search (AI_ENABLED, off by default)
  lib/              # Zod schemas shared by UI & domain, format.ts (money / date / time for display), auth-client.ts
                    # browser code ("use client", src/lib) imports from @/server only Server Actions, types and the
                    # browser-safe modules — lint rules in eslint-local-rules.mjs (MR-B2)
  env.core.ts       # the ONLY place that reads process.env (Zod, assertEnv); plain-Node code imports this
  env.ts            # server-only re-export of env.core — Next.js code (src/app, src/components) imports this
  worker.ts         # worker entry point
  mock-services.ts  # mock-services entry point; its code in src/mock-services/ (external system: never imports db / domain)
messages/           # next-intl catalogues: sr-Latn-ME.json (complete), en.json (prepared, empty)
```
