---
paths:
  - "src/server/db/**"
  - "drizzle.config.ts"
  - "docs/decisions-9-11/**"
  - "scripts/test-rls.sh"
  - "deploy/postgres/**"
---

# Database rules — migrations, RLS, grants

Moved word for word from `CLAUDE.md` (MR-G2); the numbers are CLAUDE.md's architecture-rule numbers. Claude loads this file when it reads or edits a matching file. The RLS-test line comes from CLAUDE.md's testing rules.

15. **Migrations:** Drizzle. Never edit a merged migration — add a new one. Production deploys take a `pg_dump` first; rollback is manual (redeploy the previous SHA, restore the dump if a migration broke data) — so migrations do **not** need to be backward-compatible. Migration conflict after rebase: delete your generated migration, regenerate, commit. ERD changes after gate G1 need an ADR. The **first** migration only creates the extension `ltree` (`pg_trgm` is not used — search is Meilisearch); RLS policies, roles' privileges and triggers are **SQL migrations in the same chain** (never a file re-run on every deploy) — a policy change is a new migration. Every new table gets RLS policies, a matrix entry and RLS tests in the same PR.
- RLS tests (`docs/decisions-9-11/tests/*.sql`) run **with `psql`** in CI against the real migrations (init script → migrate entry → `psql -f`; never `run_db_tests.sh`, which uses the drafts) — **edited only as `APPLIED.md` lists** (invoice sequence, no `thumb_key`, checkout locking; §4 decision 012 edits).
