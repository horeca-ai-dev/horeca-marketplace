/**
 * The supplier's price editor (stretch S1, S1-A1; ADR 017): what is typed → the inputs of the price actions, and
 * what a failed action means for the screen. Pure, no React.
 *
 * - Fields hold text. Money goes through `parseMoneyInput` (decimal comma, integer cents — no float, rule 7);
 *   the result is then checked by the SAME schemas as the server (`src/lib/schemas/pricing.ts`).
 * - Messages are catalogue keys: the server's texts are English, users read Montenegrin.
 * - "Not lower than the base price" is a NOTE, not an error: the domain allows such a price.
 */
import { z } from "zod";
import type { HandledFailure } from "@/lib/actions/classify";
import { parseMoneyInput } from "@/lib/number-input";
import {
  MAX_PRICE_TIERS,
  PRICE_TIER_MIN_QUANTITY,
  priceTierSchema,
  setPriceTiersSchema,
  type CreateBuyerPriceInput,
  type PriceTier,
  type SetPriceTiersInput,
} from "@/lib/schemas/pricing";
import { MAX_ORDER_QUANTITY } from "@/lib/schemas/product";

export { MAX_PRICE_TIERS, PRICE_TIER_MIN_QUANTITY, MAX_ORDER_QUANTITY };

type PriceErrorKey =
  `products.form.errors.price.${"required" | "invalid" | "range"}`;

// ───────────────────────── tiers ─────────────────────────

/** One row of the tier form, as text. `id` only keeps React's rows apart; it never leaves the browser. */
export type TierRow = { id: number; minQuantity: string; price: string };

export type TierRowErrors = {
  minQuantity?: `products.prices.tiers.errors.minQuantity.${"invalid" | "duplicate"}`;
  price?: PriceErrorKey;
};

export type TierFormResult =
  | { ok: true; input: SetPriceTiersInput }
  /** Errors by row index (the rows' own order). */
  | { ok: false; errors: Record<number, TierRowErrors> };

const WHOLE_NUMBER = /^\d{1,9}$/;

/** "12" → 12; anything that is not plain digits (a sign, a comma, a dot, letters, empty) → null. */
function parseQuantity(text: string): number | null {
  const trimmed = text.trim();
  return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null;
}

/** Money text → cents, or the reason it is not an acceptable price. */
function parsePrice(
  text: string,
): { cents: number } | { error: PriceErrorKey } {
  if (text.trim() === "")
    return { error: "products.form.errors.price.required" };
  const cents = parseMoneyInput(text);
  if (cents === null) return { error: "products.form.errors.price.invalid" };
  if (!priceTierSchema.shape.unitPriceCents.safeParse(cents).success)
    return { error: "products.form.errors.price.range" };
  return { cents };
}

/**
 * The rows → `setPriceTiers` input (the WHOLE list; no rows = remove every tier), or the errors per row. Every
 * row must be complete: a half-typed row is an error, never silently dropped.
 */
export function validateTierRows(
  productId: string,
  rows: readonly TierRow[],
): TierFormResult {
  const errors: Record<number, TierRowErrors> = {};
  const tiers: PriceTier[] = [];
  const seen = new Map<number, number>();
  rows.forEach((row, index) => {
    const rowErrors: TierRowErrors = {};
    const quantity = parseQuantity(row.minQuantity);
    if (
      quantity === null ||
      !priceTierSchema.shape.minQuantity.safeParse(quantity).success
    ) {
      rowErrors.minQuantity =
        "products.prices.tiers.errors.minQuantity.invalid";
    } else if (seen.has(quantity)) {
      rowErrors.minQuantity =
        "products.prices.tiers.errors.minQuantity.duplicate";
    } else {
      seen.set(quantity, index);
    }
    const price = parsePrice(row.price);
    if ("error" in price) rowErrors.price = price.error;
    if (rowErrors.minQuantity || rowErrors.price) {
      errors[index] = rowErrors;
    } else if (quantity !== null && "cents" in price) {
      tiers.push({ minQuantity: quantity, unitPriceCents: price.cents });
    }
  });
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const input = { productId, tiers };
  // The server's own schema has the last word (the list's length, the product id).
  if (!setPriceTiersSchema.safeParse(input).success) {
    return { ok: false, errors: {} };
  }
  return { ok: true, input };
}

/** Is this typed price a valid amount that is NOT below the base price? (The note under the field.) */
export function notLowerThanBase(
  priceText: string,
  basePriceCents: number,
): boolean {
  const cents = parseMoneyInput(priceText);
  return cents !== null && cents >= basePriceCents;
}

// ───────────────────────── buyer price ─────────────────────────

export type BuyerPriceValues = {
  buyerOrgId: string;
  price: string;
  /** `YYYY-MM-DD`, as a date input gives it; "" = not chosen. */
  validFrom: string;
  validTo: string;
};

export type BuyerPriceField = keyof BuyerPriceValues;

export type BuyerPriceFieldErrors = {
  buyerOrgId?: "products.prices.buyerPrices.errors.buyerOrgId.required";
  price?: PriceErrorKey;
  validFrom?: `products.prices.buyerPrices.errors.validFrom.${"required" | "invalid"}`;
  validTo?: `products.prices.buyerPrices.errors.validTo.${"invalid" | "beforeStart" | "passed"}`;
};

export type BuyerPriceFormResult =
  | { ok: true; input: CreateBuyerPriceInput }
  | { ok: false; errors: BuyerPriceFieldErrors };

const isoDate = z.iso.date();
const isIsoDate = (text: string) => isoDate.safeParse(text).success;

/**
 * The dialog's values → `createBuyerPrice` input. `today` is today's date in Podgorica (`YYYY-MM-DD`, from the
 * server): an end date before it is refused here as the domain would refuse it. ISO dates compare as strings.
 */
export function validateBuyerPrice(
  productId: string,
  values: BuyerPriceValues,
  today: string,
): BuyerPriceFormResult {
  const errors: BuyerPriceFieldErrors = {};
  if (values.buyerOrgId === "") {
    errors.buyerOrgId =
      "products.prices.buyerPrices.errors.buyerOrgId.required";
  }
  const price = parsePrice(values.price);
  if ("error" in price) errors.price = price.error;

  const validFromOk = isIsoDate(values.validFrom);
  if (values.validFrom === "") {
    errors.validFrom = "products.prices.buyerPrices.errors.validFrom.required";
  } else if (!validFromOk) {
    errors.validFrom = "products.prices.buyerPrices.errors.validFrom.invalid";
  }
  const validTo = values.validTo === "" ? null : values.validTo;
  if (validTo !== null) {
    if (!isIsoDate(validTo)) {
      errors.validTo = "products.prices.buyerPrices.errors.validTo.invalid";
    } else if (validFromOk && validTo < values.validFrom) {
      errors.validTo = "products.prices.buyerPrices.errors.validTo.beforeStart";
    } else if (validTo < today) {
      errors.validTo = "products.prices.buyerPrices.errors.validTo.passed";
    }
  }
  if (Object.keys(errors).length > 0 || "error" in price) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    input: {
      productId,
      buyerOrgId: values.buyerOrgId,
      unitPriceCents: price.cents,
      validFrom: values.validFrom,
      validTo,
    },
  };
}

// ───────────────────────── failed actions ─────────────────────────

export type PricingErrorKey =
  | `products.prices.errors.${"validation" | "changed" | "generic"}`
  | `products.errors.${"notFound" | "forbidden"}`
  | `errors.conflict.reason.${"SUPPLIER_SUSPENDED" | "BUYER_PRICE_AGREEMENT_REQUIRED" | "BUYER_PRICE_OVERLAP"}`;

export type PricingFailure = {
  /** The message of the whole form. */
  key: PricingErrorKey;
  /** Buyer-price fields the DOMAIN rejected (the tier form has no such case: its rows are checked before sending). */
  fields: BuyerPriceFieldErrors;
  /** The page is out of date (the product or the price is gone, archived, the supplier suspended): read it again. */
  stale: boolean;
};

/** One failure of a price action → what the editor shows. Every code is a case: a new one fails lint. */
export function pricingFailure(failure: HandledFailure): PricingFailure {
  const failed = (
    key: PricingErrorKey,
    stale = false,
    fields: BuyerPriceFieldErrors = {},
  ): PricingFailure => ({ key, fields, stale });
  switch (failure.code) {
    case "VALIDATION":
      // The only field the domain checks beyond the schema: an end date that has passed (the server's clock).
      return failed(
        "products.prices.errors.validation",
        false,
        failure.source === "domain" && "validTo" in failure.fieldErrors
          ? { validTo: "products.prices.buyerPrices.errors.validTo.passed" }
          : {},
      );
    case "NOT_FOUND":
      return failed("products.errors.notFound", true);
    case "FORBIDDEN":
      return failed("products.errors.forbidden");
    case "CONFLICT":
      switch (failure.reason) {
        case "SUPPLIER_SUSPENDED":
          return failed("errors.conflict.reason.SUPPLIER_SUSPENDED", true);
        case "BUYER_PRICE_AGREEMENT_REQUIRED":
          return failed(
            "errors.conflict.reason.BUYER_PRICE_AGREEMENT_REQUIRED",
          );
        case "BUYER_PRICE_OVERLAP":
          return failed("errors.conflict.reason.BUYER_PRICE_OVERLAP");
        // No reason: the product was archived while the editor was open.
        default:
          return failed("products.prices.errors.changed", true);
      }
    // No answer (network), or an unexpected server error.
    case "NETWORK":
    case "INTERNAL":
      return failed("products.prices.errors.generic");
  }
}
