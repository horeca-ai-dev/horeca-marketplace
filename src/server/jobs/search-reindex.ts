/**
 * The `search.reindex` processor (mentor review D1): the nightly rebuild of the Meilisearch product index from Postgres
 * — the same work as `pnpm search:reindex` (`reindexProducts`). Scheduled by the worker (SEARCH_REINDEX_CRON, Montenegro
 * time); the payload is empty. Safe while search and sync jobs run: search keeps working, and a product whose
 * visibility changes meanwhile is re-checked against Postgres before anything is removed (`pruneIndex`).
 */
import { getLogger } from "@/server/logger";
import { reindexProducts } from "@/server/search/sync";

const log = getLogger("search-reindex");

/** Every night at 03:00 (the worker passes the time zone). */
export const SEARCH_REINDEX_CRON = "0 3 * * *";

export async function processSearchReindex(): Promise<{
  indexed: number;
  removed: number;
}> {
  const started = Date.now();
  const result = await reindexProducts();
  log.info(
    { ...result, ms: Date.now() - started },
    "nightly search reindex done",
  );
  return result;
}
