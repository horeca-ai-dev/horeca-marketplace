/**
 * Seeds the S1 demo prices (S1-B1, ADR 017) of Gastro Oprema (supplier-a): volume tiers on two products and one
 * buyer price for Hotel Adriatik (buyer-hotel, which has the seeded active contract), so the product page, the cart
 * and checkout can show `tier` and `buyer` prices right after a seed.
 *
 * THROUGH the price services as the supplier's owner (`withTx`), like the demo contract: the real policy, RLS, the
 * contract check and the overlap constraint apply. Runs AFTER the demo orders, so those keep their base prices in
 * every environment (old ones were seeded before S1 existed).
 *
 * Idempotent: a product that already has tiers keeps them (a supplier may have changed them by hand); the hotel's
 * price is created only if the product has no price for the hotel at all.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { PriceTier } from "@/lib/schemas/pricing";
import {
  createBuyerPrice,
  getProductPricing,
  setPriceTiers,
} from "@/server/domain/prices";
import type { Db } from "../client";
import { products } from "../schema";
import { withTx } from "../tx";
import { ownerActor } from "./agreements";

export type PriceSeedResult = {
  priceTiersSeeded: number;
  buyerPricesSeeded: number;
};

/** Gastro Oprema's tiers, per SKU (net cents per piece). */
export const DEMO_PRICE_TIERS: Readonly<Record<string, readonly PriceTier[]>> =
  {
    // Radni sto RS-120, base 289,00 €.
    "GO-1004": [
      { minQuantity: 3, unitPriceCents: 27_500 },
      { minQuantity: 10, unitPriceCents: 25_900 },
    ],
    // Barski blender B-15, base 189,00 €.
    "GO-1021": [
      { minQuantity: 5, unitPriceCents: 17_900 },
      { minQuantity: 10, unitPriceCents: 16_900 },
    ],
  };

/** Hotel Adriatik's own price at Gastro Oprema: Barski frižider BF-2 (base 749,00 €), open-ended. */
export const DEMO_BUYER_PRICE = {
  buyer: "buyer-hotel",
  sku: "GO-1013",
  unitPriceCents: 69_900,
  validFrom: "2026-12-01",
} as const;

export async function seedPrices(owner: Db): Promise<PriceSeedResult> {
  const supplier = await ownerActor(owner, "supplier-a", "supplier");
  const buyer = await ownerActor(owner, DEMO_BUYER_PRICE.buyer, "buyer");
  const skus = [...Object.keys(DEMO_PRICE_TIERS), DEMO_BUYER_PRICE.sku];
  const rows = await owner
    .select({ id: products.id, sku: products.sku })
    .from(products)
    .where(
      and(
        eq(products.supplierOrgId, supplier.orgId),
        inArray(products.sku, skus),
      ),
    );
  const idOf = (sku: string) => {
    const row = rows.find((r) => r.sku === sku);
    if (!row) throw new Error(`demo product ${sku} is missing`);
    return row.id;
  };

  let priceTiersSeeded = 0;
  for (const [sku, tiers] of Object.entries(DEMO_PRICE_TIERS)) {
    const productId = idOf(sku);
    const pricing = await withTx(supplier, (tx) =>
      getProductPricing(tx, supplier, productId),
    );
    if (pricing.tiers.length > 0) continue;
    await withTx(supplier, (tx) =>
      setPriceTiers(tx, supplier, { productId, tiers: [...tiers] }),
    );
    priceTiersSeeded += 1;
  }

  let buyerPricesSeeded = 0;
  const productId = idOf(DEMO_BUYER_PRICE.sku);
  const pricing = await withTx(supplier, (tx) =>
    getProductPricing(tx, supplier, productId),
  );
  if (!pricing.buyerPrices.some((b) => b.buyerOrgId === buyer.orgId)) {
    await withTx(supplier, (tx) =>
      createBuyerPrice(tx, supplier, {
        productId,
        buyerOrgId: buyer.orgId,
        unitPriceCents: DEMO_BUYER_PRICE.unitPriceCents,
        validFrom: DEMO_BUYER_PRICE.validFrom,
        validTo: null,
      }),
    );
    buyerPricesSeeded += 1;
  }
  return { priceTiersSeeded, buyerPricesSeeded };
}
