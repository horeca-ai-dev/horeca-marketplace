/**
 * Search reindex entry point (D7-B1) — `pnpm search:reindex` locally; on the server `node dist/search-reindex.mjs` from
 * the same image, run in a one-off worker container (it needs the worker's database login and Meilisearch).
 *
 * Rebuilds the Meilisearch product index from Postgres: settings, every visible product, then removes what is no longer
 * visible. Safe to run at any time and as often as wanted; search keeps working while it runs. Use it after a fresh
 * environment, a restored dump, or a Meilisearch volume that was lost. Exits with code 1 on any failure.
 */
import { assertEnv } from "@/env.core";
import { closeDb } from "@/server/db/client";
import { getLogger } from "@/server/logger";
import { reindexProducts } from "@/server/search/sync";

const log = getLogger("search-reindex");

async function main() {
  assertEnv("search-reindex");
  const started = Date.now();
  const result = await reindexProducts();
  log.info({ ...result, ms: Date.now() - started }, "search reindex done");
}

main()
  .catch((err: unknown) => {
    log.fatal({ err }, "search reindex failed");
    process.exitCode = 1;
  })
  .finally(() => closeDb());
