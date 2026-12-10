/**
 * Checkout — the contract between the checkout screen (D9-A1) and the checkout services (D9-B1,
 * `src/server/checkout/checkout.ts`). Written first (D9-B1a) so the screen can be built while the services are written.
 * Decision 11.8 (the checkout transaction) as changed by decision 012 §4 and §7 (modes, stock check).
 *
 * The checkout is the cart's supplier groups, each becoming ONE sub-order with its own purchase mode:
 *   `direct`   — only under an ACTIVE contract with that supplier; the supplier invoices the buyer, nothing is paid here;
 *   `platform` — the buyer pays the platform by card: once the order is placed, the screen sends the buyer to the
 *                gateway's hosted card page (`paymentRedirectUrl`).
 * Before ordering, every supplier is asked for its stock (2–3 s): a group whose supplier did not answer, or whose stock
 * is short, cannot be ordered — the other groups can. The buyer orders some or all of the orderable groups; the lines
 * of the groups not ordered stay in the cart.
 *
 * Amounts are integer cents (rule 7): unit prices are NET; VAT is computed per line and rounded per line (money.ts).
 * Shared by UI and server (CLAUDE.md rule 13). Unknown keys are rejected.
 */
import { z } from "zod";
import type { AgreementState } from "./agreement";
import type { ListPriceSource } from "./pricing";
import { MAX_ORDER_QUANTITY, type PRODUCT_UNITS } from "./product";

/** Decision 012 §2; the same values as the database enum `purchase_mode`. */
export const PURCHASE_MODES = ["direct", "platform"] as const;
export type PurchaseMode = (typeof PURCHASE_MODES)[number];

/** Upper bounds of one checkout (a cart this large is not a real order). */
export const CHECKOUT_MAX_GROUPS = 50;
export const CHECKOUT_MAX_LINES = 200;

/** One line exactly as the buyer saw it on the checkout screen (from `CheckoutView`). */
const confirmedLineSchema = z.strictObject({
  productId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_ORDER_QUANTITY),
  /** The net unit price shown — if it is not the price NOW, nothing is ordered and the view comes back. */
  unitPriceCents: z.number().int().min(0),
  /**
   * The VAT rate shown (basis points; 2100 = 21 %). The same rule as the price: another rate NOW orders nothing — the
   * gross the buyer confirmed would not be the gross charged (mentor finding A2).
   */
  vatRateBps: z.number().int().min(0).max(10_000),
});

const orderedGroupSchema = z.strictObject({
  supplierOrgId: z.string().min(1).max(64),
  mode: z.enum(PURCHASE_MODES),
  lines: z.array(confirmedLineSchema).min(1).max(CHECKOUT_MAX_LINES),
});

/**
 * Places one order from the cart. `groups` = the supplier groups to order (one sub-order each), with the lines and
 * prices the buyer confirmed. Anything that differs from the cart, the prices, the contracts or the stock at that
 * moment orders NOTHING and answers `{ status: "changed" }` with a fresh view to confirm again (decision 11.8 step 5).
 *
 * `idempotencyKey`: a UUID the screen creates once per checkout attempt and sends again on a retry (double click,
 * lost answer). The same key with the same input answers the order already placed; the same key with a different
 * input is a Validation error. After a `changed` answer nothing was stored, so the same key may be sent again.
 */
export const placeOrderSchema = z
  .strictObject({
    idempotencyKey: z.uuid(),
    /** One of the buyer's own, non-archived delivery locations (company services: `listLocations`). */
    deliveryLocationId: z.uuid(),
    groups: z.array(orderedGroupSchema).min(1).max(CHECKOUT_MAX_GROUPS),
  })
  .superRefine((input, ctx) => {
    const suppliers = new Set<string>();
    const products = new Set<string>();
    let lines = 0;
    input.groups.forEach((group, g) => {
      if (suppliers.has(group.supplierOrgId)) {
        ctx.addIssue({
          code: "custom",
          path: ["groups", g, "supplierOrgId"],
          message: "Each supplier can appear only once.",
        });
      }
      suppliers.add(group.supplierOrgId);
      group.lines.forEach((line, l) => {
        if (products.has(line.productId)) {
          ctx.addIssue({
            code: "custom",
            path: ["groups", g, "lines", l, "productId"],
            message: "Each product can appear only once.",
          });
        }
        products.add(line.productId);
      });
      lines += group.lines.length;
    });
    if (lines > CHECKOUT_MAX_LINES) {
      ctx.addIssue({
        code: "custom",
        path: ["groups"],
        message: `An order can have at most ${CHECKOUT_MAX_LINES} lines.`,
      });
    }
  });

export type PlaceOrderInput = z.input<typeof placeOrderSchema>;

// ───────────────────────── results ─────────────────────────

type ProductUnit = (typeof PRODUCT_UNITS)[number];

/**
 * The supplier's answer for one line, checked just now. Buyers never see the exact quantity.
 * `ok` = enough for this quantity · `insufficient` = the supplier has less · `unknown` = no answer for it.
 */
export type CheckoutLineStock = "ok" | "insufficient" | "unknown";

export type CheckoutLine = {
  productId: string;
  sku: string;
  name: string;
  unit: ProductUnit;
  quantity: number;
  /** Net unit price NOW — what `placeOrder` must receive back. */
  unitPriceCents: number;
  /** Where the price comes from (stretch S1, ADR 017); copied onto the order line as `price_source`. */
  priceSource: ListPriceSource;
  /** `true` when it differs from the price the buyer saw when the line went into the cart. */
  priceChanged: boolean;
  vatRateBps: number;
  /** quantity × unit price; VAT on it rounded once (money.ts); gross = net + VAT. */
  netCents: number;
  vatCents: number;
  grossCents: number;
  stock: CheckoutLineStock;
};

/**
 * Whether a group can be ordered now: `ok` · `out_of_stock` (a line is `insufficient`: lower the quantity or remove
 * it) · `unknown` (the supplier's stock API did not answer in time — "availability unknown", try again later).
 */
export type CheckoutGroupAvailability = "ok" | "out_of_stock" | "unknown";

/** One supplier group = one future sub-order. */
export type CheckoutGroup = {
  supplierOrgId: string;
  supplierName: string;
  agreement: AgreementState;
  /** The modes this group may be ordered in: `["direct", "platform"]` under an active contract, else `["platform"]`. */
  modes: PurchaseMode[];
  availability: CheckoutGroupAvailability;
  lines: CheckoutLine[];
  netCents: number;
  vatCents: number;
  grossCents: number;
};

/**
 * What the checkout screen shows: the cart's supplier groups with VAT, the contract state, the allowed modes and a
 * fresh stock answer per group. Lines the buyer can no longer see are not here (the cart shows them, to remove).
 * The amounts "pay by card now" vs "invoiced by suppliers" depend on the modes chosen on the screen: the sum of the
 * chosen groups' `grossCents` per mode.
 */
export type CheckoutView = {
  groups: CheckoutGroup[];
  /** Σ of all groups (whether orderable or not). */
  netCents: number;
  vatCents: number;
  grossCents: number;
};

/** One sub-order of a placed order. */
export type PlacedSubOrder = {
  id: string;
  /** `ORD-2026-000123-1` */
  number: string;
  supplierOrgId: string;
  supplierName: string;
  mode: PurchaseMode;
  grossCents: number;
};

export type PlacedOrder = {
  id: string;
  /** `ORD-2026-000123` */
  number: string;
  subOrders: PlacedSubOrder[];
  netCents: number;
  vatCents: number;
  grossCents: number;
  /** What the buyer pays the platform by card: Σ of the `platform` sub-orders (0 = nothing to pay here). */
  platformGrossCents: number;
  /** What the suppliers invoice directly: Σ of the `direct` sub-orders. */
  directGrossCents: number;
  /**
   * Where to send the buyer to pay the platform part (the mock gateway's hosted page). `null` when nothing is due or
   * the gateway did not answer — the order page then offers "Platite" (`payOrder`, `src/lib/schemas/payment.ts`).
   */
  paymentRedirectUrl: string | null;
};

/**
 * `placed` — the order exists (also when the same request is sent again: the same order comes back).
 * `changed` — nothing was ordered: the cart, a price, a contract or the stock is not what the buyer confirmed;
 *             `checkout` is the fresh view to show and confirm again.
 */
export type PlaceOrderResult =
  | { status: "placed"; order: PlacedOrder }
  | { status: "changed"; checkout: CheckoutView };
