/**
 * The `search.sync` processor (D7-B1b). The worker hands it a BATCH of jobs (up to 100), so a CSV import of 5,000 rows
 * is synced in 50 rounds, not 5,000.
 *
 * Payloads are untrusted (rule 11): only ids, re-read here. A malformed one is skipped (and logged) instead of failing
 * the batch — a failed batch would be retried and finally dropped together with the 99 good jobs in it. Whatever the
 * payloads say, `syncProducts` indexes a product only if Postgres says it is visible now.
 *
 * Idempotent: running a batch twice gives the same index. The index settings are applied once per worker process
 * before the first sync, so a fresh environment gets them without a reindex.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { categories, products } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import {
  ensureProductIndexSettings,
  syncProducts,
  type SearchOptions,
} from "@/server/search/sync";
import { queues, type Payload } from "./queues";

const log = getLogger("search-sync");

type SyncPayload = Payload<"search.sync">;

/** The valid payloads of a batch of raw job data; the invalid ones are logged and dropped. */
export function parseSearchSyncBatch(data: readonly unknown[]): SyncPayload[] {
  const valid: SyncPayload[] = [];
  for (const item of data) {
    const parsed = queues["search.sync"].safeParse(item);
    if (parsed.success) valid.push(parsed.data);
    else
      log.warn(
        { issues: parsed.error.issues },
        "invalid search.sync payload skipped",
      );
  }
  return valid;
}

export async function processSearchSync(
  payloads: readonly SyncPayload[],
  options: SearchOptions = {},
): Promise<{ indexed: number; removed: number }> {
  const productIds = new Set<string>();
  const supplierIds = new Set<string>();
  const categoryIds = new Set<string>();
  for (const payload of payloads) {
    if ("productId" in payload) productIds.add(payload.productId);
    else if ("supplierOrgId" in payload) supplierIds.add(payload.supplierOrgId);
    else categoryIds.add(payload.categoryId);
  }

  if (supplierIds.size > 0 || categoryIds.size > 0) {
    // Every product of these suppliers / below these categories, in ANY status: a suspended supplier's products
    // must leave the index, a reinstated one's come back.
    const rows = await withSystemTx(async (tx) => {
      const found: string[] = [];
      if (supplierIds.size > 0) {
        const rows = await tx
          .select({ id: products.id })
          .from(products)
          .where(inArray(products.supplierOrgId, [...supplierIds]));
        found.push(...rows.map((r) => r.id));
      }
      if (categoryIds.size > 0) {
        // ltree: `c.path <@ a.path` = c is a or below a.
        const rows = await tx
          .select({ id: products.id })
          .from(products)
          .innerJoin(categories, eq(categories.id, products.categoryId))
          .where(
            sql`exists (select 1 from categories a where ${inArray(sql`a.id`, [...categoryIds])} and ${categories.path} <@ a.path)`,
          );
        found.push(...rows.map((r) => r.id));
      }
      return found;
    });
    for (const id of rows) productIds.add(id);
  }

  await ensureProductIndexSettings(options);
  const result = await syncProducts([...productIds], options);
  log.info(
    {
      jobs: payloads.length,
      products: productIds.size,
      suppliers: supplierIds.size,
      categories: categoryIds.size,
      ...result,
    },
    "search sync done",
  );
  return result;
}
