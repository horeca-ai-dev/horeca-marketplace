import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCents } from "./money";

describe("parseCents", () => {
  it.each([
    ["489", 48_900],
    ["489,00", 48_900],
    ["489.00", 48_900],
    ["489,5", 48_950],
    ["489.50", 48_950],
    ["0,05", 5],
    ["0.5", 50],
    ["0", 0],
    ["1234567890,99", 123_456_789_099],
  ])("reads %s as %i cents", (text, cents) => {
    expect(parseCents(text)).toBe(cents);
  });

  it.each([
    ["more than two decimals (never rounded)", "489,999"],
    ["a minus sign", "-12"],
    ["a plus sign", "+12"],
    ["a thousands separator", "1.234,56"],
    ["a space inside", "1 234"],
    ["a space around", " 12 "],
    ["a separator and nothing after it", "12,"],
    ["a separator and nothing before it", ",5"],
    ["letters", "veliki"],
    ["an exponent", "1e3"],
    ["empty", ""],
    ["more than ten digits of euros", "12345678901"],
  ])("refuses %s", (_label, text) => {
    expect(parseCents(text)).toBeNull();
  });

  it("round trip: what formatCents writes with either separator is read back exactly", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99_999_999_999 }),
        fc.constantFrom(".", ","),
        (cents, separator) => {
          const text = `${Math.floor(cents / 100)}${separator}${String(cents % 100).padStart(2, "0")}`;
          expect(parseCents(text)).toBe(cents);
        },
      ),
    );
  });

  it("never returns a non-integer, a negative number or something unsafe", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (text) => {
        const cents = parseCents(text);
        if (cents !== null) {
          expect(Number.isSafeInteger(cents)).toBe(true);
          expect(cents).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });
});
