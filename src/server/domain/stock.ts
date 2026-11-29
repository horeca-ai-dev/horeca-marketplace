/**
 * The stock badge — what the catalogue says about availability (decision 012 §7).
 *
 * One rule in one place: the product page (`getProductDetail`) and, from D7-B3, the search index use it, so a card and
 * its page can never disagree. Pure and database-free.
 *
 *   no cache row, or the supplier's stock service did not answer (`unknown`) → `unknown` ("availability unknown")
 *   answered, quantity 0                                                       → `out_of_stock`
 *   answered, quantity 1 … LOW_STOCK_THRESHOLD                                 → `low_stock`
 *   answered, more                                                             → `in_stock`
 *
 * Buyers never see the exact quantity: the cache is up to 5 minutes old, and every supplier would see its competitors'
 * stock. A badge that only changes at the thresholds also keeps search index updates rare.
 */
import type { StockBadge } from "@/lib/schemas/search";

/** "Low stock" up to and including this many pieces. */
export const LOW_STOCK_THRESHOLD = 5;

export function stockBadgeOf(
  stock: { status: "ok" | "unknown"; availableQty: number | null } | undefined,
): StockBadge {
  if (!stock || stock.status !== "ok" || stock.availableQty === null) {
    return "unknown";
  }
  if (stock.availableQty <= 0) return "out_of_stock";
  return stock.availableQty <= LOW_STOCK_THRESHOLD ? "low_stock" : "in_stock";
}
