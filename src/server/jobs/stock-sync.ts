/**
 * The `stock.sync` processor (D7-B3, decision 012 §7) — scheduled by the worker every 5 minutes.
 *
 * For every APPROVED supplier: ask its stock API about its ACTIVE products (drafts and archived products are not
 * sold), then write `product_stock` in one transaction per supplier, as the worker login (rule 2: no external call
 * inside a transaction — the API is asked first).
 *
 *   answered                       → status `ok`, the quantity, `fetched_at` now
 *   no answer (down, timeout, 4xx/5xx, a malformed body), or a SKU missing from the answer
 *                                  → status `unknown`, quantity NULL ("availability unknown")
 *
 * The search index shows only the BADGE (`stockBadgeOf`: in / low / out / unknown). A product whose badge changed gets
 * a `search.sync` job in the same transaction as its stock row; the rest of the index is left alone, so a quiet
 * 5-minute tick costs no re-indexing at all.
 *
 * Idempotent: running it twice writes the same rows (with a newer `fetched_at`) and enqueues nothing the second time.
 * One supplier's failure never stops the others. Stock is never imported from CSV.
 */
import { and, eq, inArray } from "drizzle-orm";
import {
  organization,
  orgProfiles,
  productStock,
  products,
} from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { stockBadgeOf } from "@/server/domain/stock";
import { getLogger } from "@/server/logger";
import { enqueueProductSearchSync } from "@/server/search/sync-jobs";
import { fetchSupplierStock } from "@/server/suppliers/stock-api";

const log = getLogger("stock-sync");

export const STOCK_SYNC_CRON = "*/5 * * * *";
/** A job, not a web request: more than the checkout's 2–3 s (rule 11), still short enough to keep the tick short. */
export const STOCK_API_TIMEOUT_MS = 5_000;

export type StockSyncOptions = {
  /** Only these suppliers (tests; production asks every approved supplier). */
  supplierOrgIds?: readonly string[];
  timeoutMs?: number;
};

export type StockSyncResult = {
  suppliers: number;
  /** Suppliers whose API did not answer. */
  unanswered: number;
  products: number;
  badgesChanged: number;
};

export async function processStockSync(
  options: StockSyncOptions = {},
): Promise<StockSyncResult> {
  const suppliers = await withSystemTx((tx) =>
    tx
      .select({ id: organization.id, code: organization.slug })
      .from(organization)
      .innerJoin(orgProfiles, eq(orgProfiles.organizationId, organization.id))
      .where(
        and(
          eq(orgProfiles.type, "supplier"),
          eq(orgProfiles.status, "approved"),
          options.supplierOrgIds
            ? inArray(organization.id, [...options.supplierOrgIds])
            : undefined,
        ),
      ),
  );

  const result: StockSyncResult = {
    suppliers: suppliers.length,
    unanswered: 0,
    products: 0,
    badgesChanged: 0,
  };
  for (const supplier of suppliers) {
    const outcome = await syncSupplier(
      supplier,
      options.timeoutMs ?? STOCK_API_TIMEOUT_MS,
    );
    if (!outcome.answered) result.unanswered += 1;
    result.products += outcome.products;
    result.badgesChanged += outcome.badgesChanged;
  }
  log.info(result, "stock sync done");
  return result;
}

async function syncSupplier(
  supplier: { id: string; code: string },
  timeoutMs: number,
): Promise<{ answered: boolean; products: number; badgesChanged: number }> {
  const active = await withSystemTx((tx) =>
    tx
      .select({ id: products.id, sku: products.sku })
      .from(products)
      .where(
        and(
          eq(products.supplierOrgId, supplier.id),
          eq(products.status, "active"),
        ),
      ),
  );
  if (active.length === 0) {
    return { answered: true, products: 0, badgesChanged: 0 };
  }

  // The external call, outside any transaction.
  let available: Map<string, number> | null = null;
  try {
    available = await fetchSupplierStock(
      supplier.code,
      active.map((p) => p.sku),
      { timeoutMs },
    );
  } catch (err) {
    log.warn(
      { err, supplierOrgId: supplier.id },
      "supplier stock API did not answer: availability unknown",
    );
  }

  const fetchedAt = new Date();
  const badgesChanged = await withSystemTx(async (tx) => {
    const before = await tx
      .select({
        productId: productStock.productId,
        status: productStock.status,
        availableQty: productStock.availableQty,
      })
      .from(productStock)
      .where(
        inArray(
          productStock.productId,
          active.map((p) => p.id),
        ),
      );
    const previous = new Map(before.map((row) => [row.productId, row]));

    let changed = 0;
    for (const product of active) {
      const qty = available?.get(product.sku);
      const next =
        qty === undefined
          ? { status: "unknown" as const, availableQty: null }
          : { status: "ok" as const, availableQty: qty };
      await tx
        .insert(productStock)
        .values({ productId: product.id, ...next, fetchedAt })
        .onConflictDoUpdate({
          target: productStock.productId,
          set: { ...next, fetchedAt },
        });
      if (stockBadgeOf(previous.get(product.id)) !== stockBadgeOf(next)) {
        await enqueueProductSearchSync(tx, product.id);
        changed += 1;
      }
    }
    return changed;
  });

  return {
    answered: available !== null,
    products: active.length,
    badgesChanged,
  };
}
