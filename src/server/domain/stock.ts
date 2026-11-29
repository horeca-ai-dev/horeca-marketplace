/**
 * The stock badge — what the catalogue says about availability (decision 012 §7).
 *
 * One rule in one place: the product page (`getProductDetail`) and, from D7-B3, the search index use it, so a card and
 * its page can never disagree. Pure and database-free.
 *
 *   no cache row, or the supplier's stock service did not answer (`unknown`) → `unknown` ("availability unknown")
 *   answered, quantity 0                                                       → `out_of_stock`
 *   answered, quantity above 0                                                 → `in_stock`
 */
import type { StockBadge } from "@/lib/schemas/search";

export function stockBadgeOf(
  stock: { status: "ok" | "unknown"; availableQty: number | null } | undefined,
): StockBadge {
  if (!stock || stock.status !== "ok" || stock.availableQty === null) {
    return "unknown";
  }
  return stock.availableQty > 0 ? "in_stock" : "out_of_stock";
}
