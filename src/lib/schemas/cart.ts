/**
 * The cart — the contract between the cart screen (D8-A1) and the cart services (D8-B1,
 * `src/server/domain/cart.ts`). Written first (D8-B1a) so the screen can be built while the services are written.
 *
 * One cart per BUYER ORGANIZATION, shared by all its members (decision 11.1); a product is one line. The cart is shown
 * grouped by supplier, because the purchase mode is chosen per supplier group (decision 012 §2) and each group becomes
 * one sub-order at checkout. Prices are net, in cents (rule 7): the cart only knows the BASE price (the
 * `PricingResolver` of the MVP), and VAT is added at checkout.
 *
 * Shared by UI and server (CLAUDE.md rule 13). Unknown keys are rejected.
 */
import { z } from "zod";
import type { AgreementState } from "./agreement";
import type { ListPriceSource } from "./pricing";
import { MAX_ORDER_QUANTITY, type PRODUCT_UNITS } from "./product";
import type { StockBadge } from "./search";

const quantity = z.number().int().min(1).max(MAX_ORDER_QUANTITY);

/**
 * Adds `quantity` to the product's line (creates the line if there is none). The product must be visible to the
 * buyer; the quantity of the line afterwards must be at least the product's minimum and a multiple of its step.
 */
export const addCartItemSchema = z.strictObject({
  productId: z.uuid(),
  quantity,
});

/** Sets the line to exactly `quantity` (same minimum / step rule). To take a product out, use `removeCartItem`. */
export const updateCartItemSchema = z.strictObject({
  productId: z.uuid(),
  quantity,
});

export const removeCartItemSchema = z.strictObject({
  productId: z.uuid(),
});

export type AddCartItemInput = z.input<typeof addCartItemSchema>;
export type UpdateCartItemInput = z.input<typeof updateCartItemSchema>;
export type RemoveCartItemInput = z.input<typeof removeCartItemSchema>;

// ───────────────────────── results ─────────────────────────

type ProductUnit = (typeof PRODUCT_UNITS)[number];

/**
 * A line whose product the buyer can no longer see (deactivated, archived, supplier suspended). Only "remove" is
 * offered. It cannot be shown under a supplier: RLS hides the product, and with it which supplier it belongs to.
 */
export type UnavailableCartLine = {
  available: false;
  productId: string;
  quantity: number;
};

export type AvailableCartLine = {
  available: true;
  productId: string;
  sku: string;
  name: string;
  brand: string | null;
  unit: ProductUnit;
  quantity: number;
  minOrderQty: number;
  orderStep: number;
  /**
   * The net unit price NOW for this quantity (`PricingResolver`: buyer price > volume tier > base price; ADR 017).
   */
  unitPriceCents: number;
  /** Where `unitPriceCents` comes from — "Vaša cijena" (`buyer`), a volume tier (`tier`) or the base price. */
  priceSource: ListPriceSource;
  /** The product's base price, to show next to a lower `tier` / `buyer` price. */
  basePriceCents: number;
  /** The net unit price the buyer saw when the line was added or last confirmed. */
  unitPriceCentsSeen: number;
  /** `unitPriceCents !== unitPriceCentsSeen`: show "price changed". */
  priceChanged: boolean;
  /** `unitPriceCents × quantity`. */
  lineTotalCents: number;
  vatRateBps: number;
  stock: StockBadge;
  mainImage: { imageId: string; alt: string | null } | null;
};

export type CartLine = AvailableCartLine | UnavailableCartLine;

/** All the lines of one supplier — one future sub-order. */
export type CartSupplierGroup = {
  supplierOrgId: string;
  supplierName: string;
  /** Decides which purchase modes the group offers. */
  agreement: AgreementState;
  lines: AvailableCartLine[];
  /** Net total of the group's lines. */
  subtotalCents: number;
};

export type CartView = {
  /** Groups ordered by supplier name; lines inside a group in the order they were added. */
  groups: CartSupplierGroup[];
  /** Lines whose product is no longer available, in the order they were added; not in any total. */
  unavailableLines: UnavailableCartLine[];
  /** Number of lines, the unavailable ones included (not the sum of quantities) — what the header shows. */
  lineCount: number;
  /** Net total of all available lines. */
  totalCents: number;
};
