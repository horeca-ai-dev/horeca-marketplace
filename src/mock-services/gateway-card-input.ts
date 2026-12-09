/**
 * Formatting and validation of the hosted card page's fields (D17-A3) — pure, no DOM, no Node API.
 *
 * These run in the BUYER'S BROWSER: `gateway-page-script.ts` pastes the source of `createCardInput` into the page's
 * one inline script (`Function.prototype.toString()`), so the code the unit tests exercise is the code the page
 * runs. That is why everything lives INSIDE one function and uses nothing from outside it — no import, no
 * module-level constant, no helper from another file: such a reference would exist in Node and be missing in the
 * browser. `gateway-page-script.test.ts` evaluates the pasted source in an empty context to keep it that way.
 *
 * Every check answers a CODE (or `null` when the value is fine); the Montenegrin sentences are the page's
 * (`gateway-page.ts`). The server never sees name, expiry or CVC (those inputs have no `name` attribute) and decides
 * on the card number alone, exactly as before.
 */

export type NameError = "required" | "too_short";
export type CardNumberError =
  "required" | "incomplete" | "invalid" | "not_test_card";
export type ExpiryError = "required" | "format" | "month" | "expired";
export type CvcError = "required" | "length";

/** The month a card is checked against: `month` is 1–12. */
export type YearMonth = { year: number; month: number };

export function createCardInput() {
  const CARD_DIGITS = 16;
  /** The longest card number there is (ISO/IEC 7812); more digits are dropped while typing. */
  const MAX_CARD_DIGITS = 19;
  const CVC_DIGITS = 3;

  function digitsOf(value: string): string {
    return value.replace(/\D/g, "");
  }

  /** `4242424242424242`, `4242-4242 42424242` → `4242 4242 4242 4242`; anything but digits is dropped. */
  function formatCardNumber(value: string): string {
    return digitsOf(value)
      .slice(0, MAX_CARD_DIGITS)
      .replace(/(.{4})(?=.)/g, "$1 ");
  }

  /**
   * Where the caret belongs in a formatted value so that it stays behind the same DIGIT the buyer was at:
   * `digitsBefore` = how many digits were left of the caret before formatting.
   */
  function caretAfterDigits(formatted: string, digitsBefore: number): number {
    if (digitsBefore <= 0) return 0;
    let seen = 0;
    for (let i = 0; i < formatted.length; i++) {
      const ch = formatted.charAt(i);
      if (ch >= "0" && ch <= "9") {
        seen++;
        if (seen === digitsBefore) return i + 1;
      }
    }
    return formatted.length;
  }

  /**
   * `1226` → `12/26`, `12` → `12/` (the slash appears by itself), `5` → `05/` (no month starts with 2–9).
   * `deleting`: the buyer pressed backspace — then no slash is added behind two digits, or `12/` could never be
   * shortened.
   */
  function formatExpiry(value: string, deleting = false): string {
    let digits = digitsOf(value).slice(0, 4);
    if (digits.length === 1 && digits > "1" && !deleting) digits = "0" + digits;
    if (digits.length < 2) return digits;
    if (digits.length === 2) return deleting ? digits : digits + "/";
    return digits.slice(0, 2) + "/" + digits.slice(2);
  }

  /** Up to three digits. */
  function formatCvc(value: string): string {
    return digitsOf(value).slice(0, CVC_DIGITS);
  }

  /** The Luhn checksum over a string of digits (an empty string is not valid). */
  function luhnValid(digits: string): boolean {
    if (!/^\d+$/.test(digits)) return false;
    let sum = 0;
    let double = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let digit = digits.charCodeAt(i) - 48;
      if (double) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      double = !double;
    }
    return sum % 10 === 0;
  }

  function nameError(value: string): NameError | null {
    const name = value.trim();
    if (name === "") return "required";
    return name.length < 2 ? "too_short" : null;
  }

  /**
   * `testCards`: the documented numbers, digits only. A number that is complete and passes Luhn but is not one of
   * them is refused HERE, before the form is sent — a real card typed by mistake does not leave the browser.
   */
  function cardNumberError(
    value: string,
    testCards: readonly string[],
  ): CardNumberError | null {
    const digits = digitsOf(value);
    if (digits === "") return "required";
    if (digits.length < CARD_DIGITS) return "incomplete";
    if (!luhnValid(digits)) return "invalid";
    return testCards.indexOf(digits) === -1 ? "not_test_card" : null;
  }

  /** `MM/YY`, year 20YY; a card is good until the END of its month. */
  function expiryError(value: string, now: YearMonth): ExpiryError | null {
    const text = value.trim();
    if (text === "") return "required";
    const match = /^(\d{2})\s*\/\s*(\d{2})$/.exec(text);
    if (!match) return "format";
    const month = Number(match[1]);
    const year = 2000 + Number(match[2]);
    if (month < 1 || month > 12) return "month";
    if (year < now.year || (year === now.year && month < now.month))
      return "expired";
    return null;
  }

  function cvcError(value: string): CvcError | null {
    const text = value.trim();
    if (text === "") return "required";
    return /^\d+$/.test(text) && text.length === CVC_DIGITS ? null : "length";
  }

  return {
    digitsOf,
    formatCardNumber,
    caretAfterDigits,
    formatExpiry,
    formatCvc,
    luhnValid,
    nameError,
    cardNumberError,
    expiryError,
    cvcError,
  };
}

export type CardInput = ReturnType<typeof createCardInput>;

/** The same helpers for Node (tests, and anything on the server that wants them). */
export const cardInput: CardInput = createCardInput();
