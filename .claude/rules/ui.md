---
paths:
  - "src/app/**"
  - "src/components/**"
  - "src/i18n/**"
  - "messages/**"
  - "src/proxy.ts"
  - "next.config.ts"
  - "DESIGN.md"
---

# UI rules — reads and writes from the screens

Moved word for word from `CLAUDE.md` (MR-G2); the numbers are CLAUDE.md's architecture-rule numbers. Claude loads this file when it reads or edits a matching file. DESIGN.md holds the tokens, components, screens and copy.

4. **Reads and writes.** Reads: Server Components call domain query functions. Writes: Server Actions via **next-safe-action** — validate with Zod → resolve actor → `withTx()` → domain function → typed result. Actions contain no business logic.

Security rules for this area, moved word for word from `CLAUDE.md` → Security rules (MR-G2):

- **Security headers** (README → "Security headers"; `src/lib/security/headers.ts`): the fixed ones for every response in `next.config.ts`, the nonce-based Content-Security-Policy in `src/proxy.ts` — never in Nginx. No inline `<script>` without the nonce, no `eval`; a new external origin (script, image, font, API) is added to the policy first. **No HSTS** — TLS ends at a proxy we do not control.
