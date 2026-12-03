/**
 * Prices as integer cents, parsed from TEXT — never through floating-point arithmetic
 * (same rule as the app's money code, CLAUDE.md rule 7).
 */

const MAX_CENTS = 100_000_000; // 1 000 000 €: anything above is a parsing mistake, not a price

/** `"12"`, `"12.5"`, `"12.50"` → cents. Anything else (sign, 3+ decimals, exponent) → null. */
export function decimalToCents(text: string): number | null {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const euros = Number(match[1]);
  const cents = Number((match[2] ?? "").padEnd(2, "0"));
  const total = euros * 100 + cents;
  return total > 0 && total <= MAX_CENTS ? total : null;
}

/**
 * A displayed price → cents: `"55,25 €"`, `"1.234,56 €"` (comma decimals, dots for thousands)
 * or `"27.99"`. Returns null when the text is not one unambiguous price.
 */
export function parseEuroPrice(text: string): number | null {
  const cleaned = text.replace(/[\s €]|EUR/g, "");
  if (cleaned.includes(",")) {
    if (!/^\d{1,3}(?:\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(cleaned)) {
      return null;
    }
    return decimalToCents(cleaned.replaceAll(".", "").replace(",", "."));
  }
  return decimalToCents(cleaned);
}

/**
 * A JSON number price (e.g. `1.99`) → cents. `String()` gives the shortest text that round-trips,
 * so the digits the shop sent are read back as text and no float is multiplied.
 */
export function jsonPriceToCents(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  return decimalToCents(String(value));
}
