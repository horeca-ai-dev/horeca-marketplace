/**
 * Contract of stretch S1 (S1-B1, ADR 017): volume price tiers and buyer-specific prices, for the supplier's price
 * editor and the buyer's "Vaša cijena" / tier display (S1-A1).
 *
 * - A **tier** belongs to a product: from `minQuantity` pieces of ONE cart line upwards, the net unit price is
 *   `unitPriceCents`. Every buyer sees a product's tiers. No validity window.
 * - A **buyer price** belongs to (product, buyer): the net unit price for that one buyer from `validFrom` to `validTo`
 *   (ISO dates, both days included, the calendar of Europe/Podgorica; `validTo = null` = open-ended). Two periods of
 *   the same product and buyer never overlap. Only the named buyer, the supplier that set it and the platform see it.
 *   The supplier may name only a buyer it has an ACTIVE contract with (checked when the price is created).
 * - Precedence (`PricingResolver`, `src/server/domain/pricing.ts`): buyer price > the tier of the highest
 *   `minQuantity` the line reaches > the product's base price. The applied source is snapshotted on the order line.
 * - The catalogue cards, the search index and the price filter keep the BASE price (README → Known limitations).
 *
 * Money is an integer number of cents, net of VAT (rule 7). Validation messages are English: the screen shows its own
 * Montenegrin text per field (`fieldErrors`), like every other form.
 */
import { z } from "zod";
import { MAX_ORDER_QUANTITY } from "./product";

/** The price a cart / checkout line got from the resolver. `rfq` (S5) never comes from it. */
export const LIST_PRICE_SOURCES = ["base", "tier", "buyer"] as const;
export type ListPriceSource = (typeof LIST_PRICE_SOURCES)[number];

/** At most this many tiers per product. */
export const MAX_PRICE_TIERS = 5;
/** A tier starts at 2 pieces or more — from 1 piece it would simply be the base price. */
export const PRICE_TIER_MIN_QUANTITY = 2;

/** Same ceiling as `products.base_price_cents`. */
const unitPriceCents = z.number().int().min(1).max(100_000_000);

// ───────────────────────── inputs ─────────────────────────

export const priceTierSchema = z.strictObject({
  minQuantity: z
    .number()
    .int()
    .min(PRICE_TIER_MIN_QUANTITY)
    .max(MAX_ORDER_QUANTITY),
  unitPriceCents,
});

/**
 * Replaces ALL tiers of one product with this list (an empty list removes them). One save of the editor = one call,
 * so there is no "tier id" in the contract. The order of the list does not matter; the answer is sorted.
 */
export const setPriceTiersSchema = z.strictObject({
  productId: z.uuid(),
  tiers: z
    .array(priceTierSchema)
    .max(MAX_PRICE_TIERS)
    .refine(
      (tiers) => new Set(tiers.map((t) => t.minQuantity)).size === tiers.length,
      { message: "Two tiers start at the same quantity." },
    ),
});
export type SetPriceTiersInput = z.input<typeof setPriceTiersSchema>;

/**
 * A new buyer price. A correction is "delete + create": a price is never edited, so an order line's `price_source`
 * always points at something that was true when it was ordered.
 */
export const createBuyerPriceSchema = z
  .strictObject({
    productId: z.uuid(),
    /** A buyer organization the supplier has an active contract with (the editor lists them from `listAgreements`). */
    buyerOrgId: z.string().min(1).max(64),
    unitPriceCents,
    validFrom: z.iso.date(),
    /** `null` = no end date. */
    validTo: z.iso.date().nullable(),
  })
  .refine((p) => p.validTo === null || p.validTo >= p.validFrom, {
    message: "The end date is before the start date.",
    path: ["validTo"],
  });
export type CreateBuyerPriceInput = z.input<typeof createBuyerPriceSchema>;

export const deleteBuyerPriceSchema = z.strictObject({
  buyerPriceId: z.uuid(),
});
export type DeleteBuyerPriceInput = z.input<typeof deleteBuyerPriceSchema>;

// ───────────────────────── results ─────────────────────────

export type PriceTier = { minQuantity: number; unitPriceCents: number };

/** Against today's date in Podgorica: `upcoming` (starts later) · `current` (applies today) · `ended`. */
export type BuyerPriceState = "upcoming" | "current" | "ended";

export type BuyerPriceView = {
  id: string;
  productId: string;
  buyerOrgId: string;
  /** The buyer's current legal name. */
  buyerName: string;
  unitPriceCents: number;
  validFrom: string;
  validTo: string | null;
  state: BuyerPriceState;
};

/**
 * The supplier's price editor for one of its products (the platform may read it). `getProductPricing`.
 * Tiers ascending by `minQuantity`; buyer prices by buyer name, then the newest period first.
 */
export type ProductPricingView = {
  productId: string;
  basePriceCents: number;
  tiers: PriceTier[];
  buyerPrices: BuyerPriceView[];
};

/** "Vaša cijena" on the product page: the buyer's own price valid TODAY, if there is one. */
export type YourPrice = { unitPriceCents: number; validTo: string | null };
