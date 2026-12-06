/**
 * Enqueue a search sync INSIDE the caller's transaction (D7-B1b, rule 11): the job exists exactly when the change
 * commits, and a rolled-back change leaves no job. The worker's `search.sync` processor does the Meilisearch part.
 *
 *   product   updateProduct, setProductStatus (and so the CSV import, which calls them)
 *   supplier  a supplier's legal name changed (updateOrgProfile); suspend / reinstate when that service exists
 *   category  renameCategory, deactivateCategory, reactivateCategory (D14-A3) — every product below it
 *
 * Each job is retried with a growing wait (SEARCH_SYNC_RETRY) while Meilisearch does not answer.
 */
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { SEARCH_SYNC_RETRY } from "@/server/jobs/queues";

export function enqueueProductSearchSync(tx: Tx, productId: string) {
  return enqueue(tx, "search.sync", { productId }, SEARCH_SYNC_RETRY);
}

export function enqueueSupplierSearchSync(tx: Tx, supplierOrgId: string) {
  return enqueue(tx, "search.sync", { supplierOrgId }, SEARCH_SYNC_RETRY);
}

export function enqueueCategorySearchSync(tx: Tx, categoryId: string) {
  return enqueue(tx, "search.sync", { categoryId }, SEARCH_SYNC_RETRY);
}
