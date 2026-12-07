---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "tests/**"
  - "vitest.config.ts"
  - "playwright.config.ts"
---

# Testing rules

Moved word for word from `CLAUDE.md` → Testing rules (MR-G2); the RLS-test line is in `database.md`. Claude loads this file when it reads or edits a matching file.

- **Required** for critical logic: money, order splitting, commission, state machines, CSV validation, authorization matrix, search visibility, payment-event processing (duplicate / forged / out-of-order), contracts.
- Money and state machines: tests first (or together). **fast-check** property tests for invariants: order gross = Σ sub-order gross = Σ line gross · platform: payable + commission = sub-order **gross** · direct: sub-order entries sum to −commission · 0 ≤ commission ≤ sub-order net · no negative amounts · ledger balance = Σ entries · a cancelled sub-order's entries sum to 0 · order totals never change after checkout. The worked examples in `money-vectors.json` are unit-test vectors. A property test that asserts its cases were covered (e.g. "every status came up") guarantees that with fixed fast-check `examples` — never with the random draw alone, which makes CI fail by chance.
- Integration tests use **real** Postgres and Meilisearch via Testcontainers. Never mock the database.
- Keep the **transaction-rollback test**: a forced failure during checkout must leave nothing persisted.
- E2E (Playwright): a **smoke test** after every staging deploy; the **full suite** (Definition of Done scenarios) before each gate.
- A bug fix starts with a failing test.
