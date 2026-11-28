/**
 * What a user types into a money or number field → a value the schemas accept (D6-A2).
 *
 * The UI writes numbers the Montenegrin way (DESIGN.md → Content and copy): decimal COMMA, dot for
 * thousands — "1.234,56". So a dot is never a decimal point here: "489.50" is rejected instead of being
 * read as 489,50 or 48.950 (a silent guess about money is worse than an error message).
 *
 * Parsing only, on strings — no float ever holds a money amount (CLAUDE.md rule 7), and nothing here
 * calculates: arithmetic and rounding stay in src/server/domain/money.ts.
 */

/** Digits, optionally grouped by dots in threes: "1234" or "1.234". */
const WHOLE = String.raw`(\d+|\d{1,3}(?:\.\d{3})+)`;
const MONEY = new RegExp(`^${WHOLE}(?:,(\\d{1,2}))?$`);
const DECIMAL = new RegExp(`^(-?)${WHOLE}(?:,(\\d+))?$`);

const stripDots = (digits: string) => digits.replaceAll(".", "");

/**
 * "489", "489,5", "489,50", "1.234,56" (an optional "€" and spaces are ignored) → integer cents.
 * null: not an amount (empty, a dot as decimal point, three decimals, a minus sign, letters).
 */
export function parseMoneyInput(text: string): number | null {
  const match = MONEY.exec(text.replace(/[\s €]/g, ""));
  if (!match) return null;
  const euros = stripDots(match[1]!);
  const cents = (match[2] ?? "").padEnd(2, "0");
  const value = Number(`${euros}${cents}`);
  return Number.isSafeInteger(value) ? value : null;
}

/** Integer cents → the text of the money field: 48900 → "489,00" (no thousands dots while editing). */
export function moneyInputText(cents: number | bigint): string {
  const digits = cents.toString().padStart(3, "0");
  return `${digits.slice(0, -2)},${digits.slice(-2)}`;
}

/** "12", "12,5", "-3,25", "1.500" → a number. null: empty or not a number written with a decimal comma. */
export function parseDecimalInput(text: string): number | null {
  const match = DECIMAL.exec(text.replace(/[\s ]/g, ""));
  if (!match) return null;
  const value = Number(
    `${match[1]}${stripDots(match[2]!)}${match[3] ? `.${match[3]}` : ""}`,
  );
  return Number.isFinite(value) ? value : null;
}

/** A stored number → the text of a number field: 12.5 → "12,5". */
export function decimalInputText(value: number): string {
  return String(value).replace(".", ",");
}
