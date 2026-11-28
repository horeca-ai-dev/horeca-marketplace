/**
 * Reading single cells of a product CSV (D6-B2). Pure functions: text in, a typed value or `null` out. The messages
 * are not here — the reader knows which column and which rule failed and picks the text.
 *
 * Decimal separators (APPLIED.md · D6-B2): in a `;` file a number may use a comma or a dot ("489,50"); in a `,`
 * file only a dot, because there a comma is the cell separator — a quoted "489,50" is refused with its own message
 * instead of being guessed at.
 */

export type Delimiter = ";" | ",";

/** `;` or `,`, whichever the header line has more of (a one-column file has neither and is refused by the header check). */
export function detectDelimiter(headerLine: string): Delimiter {
  const semicolons = headerLine.split(";").length - 1;
  const commas = headerLine.split(",").length - 1;
  return semicolons >= commas ? ";" : ",";
}

/** The text of a number as JavaScript reads it ("12,5" → "12.5"), or `"comma"` / `null` when it is not allowed. */
export function normalizeDecimal(
  text: string,
  delimiter: Delimiter,
): string | "comma" | null {
  if (delimiter === "," && text.includes(",")) return "comma";
  const normalized = text.replace(",", ".");
  return /^-?\d+(?:\.\d+)?$/.test(normalized) ? normalized : null;
}

/** A whole number written with digits only. */
export function parseInteger(text: string): number | null {
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}

const TRUE_WORDS = new Set(["true", "yes", "1"]);
const FALSE_WORDS = new Set(["false", "no", "0"]);

export function parseBoolean(text: string): boolean | null {
  const word = text.toLowerCase();
  if (TRUE_WORDS.has(word)) return true;
  if (FALSE_WORDS.has(word)) return false;
  return null;
}
