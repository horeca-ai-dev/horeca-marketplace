/**
 * PricingResolver — the net unit price a buyer pays for a product (money-rules: "unit price = PricingResolver
 * result"). Used by the cart (add, update, the view), and so by the checkout, which records the `source` on the order
 * line (`order_lines.price_source`), and by the seed's demo orders.
 *
 * Stretch S1 (ADR 017): a buyer price valid today > the tier with the highest `min_quantity` that the LINE's quantity
 * reaches > the base price. The buyer price wins even when a tier would be cheaper (it is what the two companies
 * agreed). With no tiers and no buyer prices every line gets its base price, exactly as in the MVP.
 */
import type { ListPriceSource, PriceTier } from "@/lib/schemas/pricing";
import type { priceSource } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { loadCurrentBuyerPrices, loadPriceTiers } from "./prices";

export type PriceSource = (typeof priceSource.enumValues)[number];
/** The resolver never answers `rfq` (S5 quotes are not list prices). */
export type UnitPrice = { unitPriceCents: number; source: ListPriceSource };

/** One line to price: the product, its base price and the line's quantity. */
export type PricedLine = {
  id: string;
  basePriceCents: number;
  quantity: number;
};

/** The precedence, pure: buyer price > the highest tier the quantity reaches > base. `tiers` in any order. */
export function pickUnitPrice(
  line: { basePriceCents: number; quantity: number },
  tiers: readonly PriceTier[],
  buyerPriceCents: number | null,
): UnitPrice {
  if (buyerPriceCents !== null) {
    return { unitPriceCents: buyerPriceCents, source: "buyer" };
  }
  let reached: PriceTier | undefined;
  for (const tier of tiers) {
    if (
      tier.minQuantity <= line.quantity &&
      (!reached || tier.minQuantity > reached.minQuantity)
    ) {
      reached = tier;
    }
  }
  return reached
    ? { unitPriceCents: reached.unitPriceCents, source: "tier" }
    : { unitPriceCents: line.basePriceCents, source: "base" };
}

/** The price of each line, by product id (one line per product, as in the cart). Two reads, whatever the count. */
export async function resolveUnitPrices(
  tx: Tx,
  actor: Actor,
  lines: readonly PricedLine[],
): Promise<Map<string, UnitPrice>> {
  const ids = lines.map((l) => l.id);
  const tiersOf = await loadPriceTiers(tx, ids);
  const buyerPriceOf = await loadCurrentBuyerPrices(tx, actor, ids);
  return new Map(
    lines.map((line) => [
      line.id,
      pickUnitPrice(
        line,
        tiersOf.get(line.id) ?? [],
        buyerPriceOf.get(line.id)?.unitPriceCents ?? null,
      ),
    ]),
  );
}
