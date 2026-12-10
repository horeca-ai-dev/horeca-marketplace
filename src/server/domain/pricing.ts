/**
 * PricingResolver — the net unit price a buyer pays for a product (money-rules: "unit price = PricingResolver
 * result"). Used by the cart now and by the checkout (D9-B1), which records the `source` on the order line.
 *
 * MVP: the product's BASE price for everybody. Stretch S1 (buyer-specific price > volume tier > base) changes only
 * this module; that is why it already takes the transaction and the actor it does not need yet.
 */
import type { ListPriceSource } from "@/lib/schemas/pricing";
import type { priceSource } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";

export type PriceSource = (typeof priceSource.enumValues)[number];
/** The resolver never answers `rfq` (S5 quotes are not list prices). */
export type UnitPrice = { unitPriceCents: number; source: ListPriceSource };

export async function resolveUnitPrices(
  _tx: Tx,
  _actor: Actor,
  products: readonly { id: string; basePriceCents: number }[],
): Promise<Map<string, UnitPrice>> {
  return new Map(
    products.map((p) => [
      p.id,
      { unitPriceCents: p.basePriceCents, source: "base" as const },
    ]),
  );
}
