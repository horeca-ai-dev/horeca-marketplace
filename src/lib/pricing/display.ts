/**
 * What a buyer is shown about a price (stretch S1, S1-A1; ADR 017). Pure: no React, no server code, and no
 * arithmetic — the amounts are the ones the server answered, only chosen and compared here (rule 7).
 *
 * Precedence is the resolver's (`src/server/domain/pricing.ts`): buyer price > volume tier > base price. So a
 * buyer with an own price is NOT shown the product's tiers: they would promise a price this buyer does not get.
 */
import type {
  ListPriceSource,
  PriceTier,
  YourPrice,
} from "@/lib/schemas/pricing";

/** The price block of the product page. */
export type ProductPriceDisplay = {
  /** The amount in the large figures: the buyer's own price, else the base price. */
  unitPriceCents: number;
  /** `true`: label it „Vaša cijena“. */
  isYourPrice: boolean;
  /** The base price to state next to an own price; `null` = nothing to state. */
  basePriceCents: number | null;
  /** The own price's last day (`YYYY-MM-DD`); `null` = open-ended, or no own price. */
  validTo: string | null;
  /** The tiers to list, lowest quantity first; empty with an own price. */
  tiers: PriceTier[];
};

export function productPriceDisplay(product: {
  basePriceCents: number;
  priceTiers: readonly PriceTier[];
  yourPrice: YourPrice | null;
}): ProductPriceDisplay {
  if (product.yourPrice !== null) {
    return {
      unitPriceCents: product.yourPrice.unitPriceCents,
      isYourPrice: true,
      basePriceCents: product.basePriceCents,
      validTo: product.yourPrice.validTo,
      tiers: [],
    };
  }
  return {
    unitPriceCents: product.basePriceCents,
    isYourPrice: false,
    basePriceCents: null,
    validTo: null,
    tiers: [...product.priceTiers].sort(
      (a, b) => a.minQuantity - b.minQuantity,
    ),
  };
}

/** The note under a cart line's unit price; `null` for a line at its base price. */
export type CartPriceNote = {
  source: Exclude<ListPriceSource, "base">;
  /** The base price to state next to it; `null` when it is the same amount. */
  basePriceCents: number | null;
};

export function cartPriceNote(line: {
  priceSource: ListPriceSource;
  unitPriceCents: number;
  basePriceCents: number;
}): CartPriceNote | null {
  if (line.priceSource === "base") return null;
  return {
    source: line.priceSource,
    basePriceCents:
      line.basePriceCents === line.unitPriceCents ? null : line.basePriceCents,
  };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A calendar date of the contract (`YYYY-MM-DD`) → "31.12.2026" (DESIGN.md → dates). On the text itself: a
 * `Date` would move the day in a time zone west of UTC. Anything else is returned as it came.
 */
export function formatIsoDate(isoDate: string): string {
  const match = ISO_DATE.exec(isoDate);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : isoDate;
}
