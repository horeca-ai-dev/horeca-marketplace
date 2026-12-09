/**
 * The hosted card page's input helpers (D17-A3): grouping in fours, the automatic slash, Luhn, and what each field
 * refuses. The same functions run in the browser (`gateway-page-script.ts`).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cardInput } from "./gateway-card-input";
import { TEST_CARDS } from "./gateway-types";

const TEST_NUMBERS = Object.values(TEST_CARDS);
const NOW = { year: 2026, month: 12 };

/** A string of `length` digits. */
const digitString = (length: number) =>
  fc
    .array(fc.integer({ min: 0, max: 9 }), {
      minLength: length,
      maxLength: length,
    })
    .map((digits) => digits.join(""));

describe("formatCardNumber", () => {
  it.each([
    ["", ""],
    ["4", "4"],
    ["4242", "4242"],
    ["42424", "4242 4"],
    ["4242424242424242", "4242 4242 4242 4242"],
    ["4242 4242 4242 4242", "4242 4242 4242 4242"],
    ["4242-4242-4242-4242", "4242 4242 4242 4242"],
    [" 42x42 ", "4242"],
    // 19 digits at most; the rest is dropped.
    ["12345678901234567890123", "1234 5678 9012 3456 789"],
  ])("%j → %j", (typed, shown) => {
    expect(cardInput.formatCardNumber(typed)).toBe(shown);
  });

  it("keeps the digits, in order, and is stable when applied again", () => {
    fc.assert(
      fc.property(fc.string(), (typed) => {
        const shown = cardInput.formatCardNumber(typed);
        expect(shown).toMatch(/^(\d{4} )*\d{0,4}$/);
        expect(shown.endsWith(" ")).toBe(false);
        expect(cardInput.digitsOf(shown)).toBe(
          cardInput.digitsOf(typed).slice(0, 19),
        );
        expect(cardInput.formatCardNumber(shown)).toBe(shown);
      }),
    );
  });
});

describe("caretAfterDigits", () => {
  it.each([
    ["4242 4242", 0, 0],
    ["4242 4242", 1, 1],
    ["4242 4242", 4, 4],
    // The fifth digit sits behind the space.
    ["4242 4242", 5, 6],
    ["4242 4242", 8, 9],
    ["4242 4242", 12, 9],
    ["", 3, 0],
  ])("in %j behind %i digits → %i", (formatted, digits, caret) => {
    expect(cardInput.caretAfterDigits(formatted, digits)).toBe(caret);
  });
});

describe("formatExpiry", () => {
  it.each([
    ["", ""],
    ["1", "1"],
    ["0", "0"],
    // No month starts with 2–9: the zero and the slash are added.
    ["5", "05/"],
    ["12", "12/"],
    ["122", "12/2"],
    ["1226", "12/26"],
    ["12/26", "12/26"],
    ["12 / 26", "12/26"],
    ["122699", "12/26"],
    ["ab", ""],
  ])("typing %j → %j", (typed, shown) => {
    expect(cardInput.formatExpiry(typed)).toBe(shown);
  });

  it.each([
    // Backspace over the slash: it must not come back.
    ["12", "12"],
    ["5", "5"],
    ["12/2", "12/2"],
    ["1", "1"],
  ])("deleting, %j stays %j", (left, shown) => {
    expect(cardInput.formatExpiry(left, true)).toBe(shown);
  });

  it("is stable when applied again", () => {
    fc.assert(
      fc.property(fc.string(), (typed) => {
        const shown = cardInput.formatExpiry(typed);
        expect(shown).toMatch(/^(\d?|\d{2}\/\d{0,2})$/);
        expect(cardInput.formatExpiry(shown)).toBe(shown);
      }),
    );
  });
});

describe("formatCvc", () => {
  it.each([
    ["", ""],
    ["12", "12"],
    ["1234", "123"],
    ["1a2b3", "123"],
  ])("%j → %j", (typed, shown) => {
    expect(cardInput.formatCvc(typed)).toBe(shown);
  });
});

describe("luhnValid", () => {
  it("accepts every documented test card", () => {
    for (const card of TEST_NUMBERS)
      expect([card, cardInput.luhnValid(card)]).toEqual([card, true]);
  });

  it.each([[""], ["4242 4242 4242 4242"], ["abcd"], ["4242424242424241"]])(
    "refuses %j",
    (value) => {
      expect(cardInput.luhnValid(value)).toBe(false);
    },
  );

  it("changing any one digit of a valid number makes it invalid", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TEST_NUMBERS),
        fc.integer({ min: 0, max: 15 }),
        fc.integer({ min: 1, max: 9 }),
        (card, at, shift) => {
          const changed = (Number(card[at]) + shift) % 10;
          const wrong = card.slice(0, at) + changed + card.slice(at + 1);
          expect(cardInput.luhnValid(wrong)).toBe(false);
        },
      ),
    );
  });

  it("exactly one check digit completes any 15 digits", () => {
    fc.assert(
      fc.property(digitString(15), (start) => {
        const valid = [..."0123456789"].filter((last) =>
          cardInput.luhnValid(start + last),
        );
        expect(valid).toHaveLength(1);
      }),
    );
  });
});

describe("nameError", () => {
  it.each([
    ["", "required"],
    ["   ", "required"],
    ["A", "too_short"],
    [" A ", "too_short"],
    ["Ana Kovač", null],
  ] as const)("%j → %j", (value, error) => {
    expect(cardInput.nameError(value)).toBe(error);
  });
});

describe("cardNumberError", () => {
  it.each([
    ["", "required"],
    ["  ", "required"],
    ["abc", "required"],
    ["4242", "incomplete"],
    ["4242 4242 4242 424", "incomplete"],
    // 16 digits, wrong checksum.
    ["4242 4242 4242 4241", "invalid"],
    // Passes Luhn, but is not one of ours (a number from the public test lists of the card schemes).
    ["5555 5555 5555 4444", "not_test_card"],
    ["4242 4242 4242 4242", null],
    ["4000-0000-0000-3220", null],
  ] as const)("%j → %j", (value, error) => {
    expect(cardInput.cardNumberError(value, TEST_NUMBERS)).toBe(error);
  });

  it("accepts exactly the documented numbers", () => {
    for (const card of TEST_NUMBERS) {
      expect(cardInput.cardNumberError(card, TEST_NUMBERS)).toBeNull();
      expect(cardInput.cardNumberError(card, [])).toBe("not_test_card");
    }
  });
});

describe("expiryError (now = 12/2026)", () => {
  it.each([
    ["", "required"],
    ["12", "format"],
    ["12/", "format"],
    ["12/2", "format"],
    ["1/26", "format"],
    ["12/2026", "format"],
    ["00/27", "month"],
    ["13/27", "month"],
    // Last month, and any month of an earlier year.
    ["11/26", "expired"],
    ["12/25", "expired"],
    // Good until the end of its month.
    ["12/26", null],
    ["01/27", null],
    ["12 / 30", null],
  ] as const)("%j → %j", (value, error) => {
    expect(cardInput.expiryError(value, NOW)).toBe(error);
  });

  it("what formatExpiry makes of four digits is never a format error", () => {
    fc.assert(
      fc.property(digitString(4), (typed) => {
        const shown = cardInput.formatExpiry(typed);
        expect(cardInput.expiryError(shown, NOW)).not.toBe("format");
      }),
    );
  });
});

describe("cvcError", () => {
  it.each([
    ["", "required"],
    [" ", "required"],
    ["12", "length"],
    ["1234", "length"],
    ["12a", "length"],
    ["123", null],
    ["000", null],
  ] as const)("%j → %j", (value, error) => {
    expect(cardInput.cvcError(value)).toBe(error);
  });
});
