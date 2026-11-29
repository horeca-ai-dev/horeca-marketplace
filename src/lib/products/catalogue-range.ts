/**
 * The "from – to" inputs of the catalogue's filter panel (D7-A1): the price range in € and the range of a
 * number attribute. Text typed the Montenegrin way (decimal comma) → values the URL and the schema accept.
 *
 * No arithmetic and no floats for money: `parseMoneyInput` builds integer cents from the digits of the
 * text (src/lib/number-input.ts); comparing two integers is the only thing done with them here.
 */
import { parseDecimalInput, parseMoneyInput } from "@/lib/number-input";
import { searchProductsSchema } from "@/lib/schemas/search";
import { isUrlNumber } from "./catalogue-url";

/** "12,50" → 1250 cents; null when it is not an amount or is above what the search accepts. */
export function parsePriceInput(text: string): number | null {
  const cents = parseMoneyInput(text);
  if (cents === null) return null;
  return searchProductsSchema.safeParse({ minPriceCents: cents }).success
    ? cents
    : null;
}

/** "0,5" → 0.5; null when it is not a number or cannot be written into the URL (too long, too precise). */
export function parseAttributeNumberInput(text: string): number | null {
  const value = parseDecimalInput(text);
  return value !== null && isUrlNumber(value) ? value : null;
}

export type RangeInput =
  | { ok: true; min: number | undefined; max: number | undefined }
  /** `min` / `max`: that field is not a value; `order`: from is above to. */
  | { ok: false; error: "min" | "max" | "order" };

/** Two text fields → a range. An empty field is an open end; both empty removes the filter. */
export function readRangeInput(
  minText: string,
  maxText: string,
  parse: (text: string) => number | null,
): RangeInput {
  const read = (text: string) =>
    text.trim() === "" ? undefined : parse(text.trim());
  const min = read(minText);
  if (min === null) return { ok: false, error: "min" };
  const max = read(maxText);
  if (max === null) return { ok: false, error: "max" };
  if (min !== undefined && max !== undefined && min > max) {
    return { ok: false, error: "order" };
  }
  return { ok: true, min, max };
}
