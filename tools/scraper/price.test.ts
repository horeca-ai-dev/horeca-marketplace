import { describe, expect, it } from "vitest";
import { decimalToCents, jsonPriceToCents, parseEuroPrice } from "./price";

describe("parseEuroPrice", () => {
  it.each([
    ["55,25 €", 5525],
    ["  1.249,00 € ", 124900],
    ["12.345,6 €", 1234560],
    ["27.99", 2799],
    ["88,00 EUR", 8800],
    ["7 €", 700],
  ])("reads %j as %i cents", (text, cents) => {
    expect(parseEuroPrice(text)).toBe(cents);
  });

  it.each(["", "€", "na upit", "0,00 €", "-5,00 €", "1,234,56", "12,345 €"])(
    "rejects %j",
    (text) => {
      expect(parseEuroPrice(text)).toBeNull();
    },
  );
});

describe("decimalToCents / jsonPriceToCents", () => {
  it("pads one decimal and reads whole numbers", () => {
    expect(decimalToCents("1249.9")).toBe(124990);
    expect(decimalToCents("12")).toBe(1200);
  });

  it("has no float drift on values that are not exact in binary", () => {
    // 1.15 * 100 === 114.99999999999999 in floating point.
    expect(jsonPriceToCents(1.15)).toBe(115);
    expect(jsonPriceToCents(0.07)).toBe(7);
    expect(jsonPriceToCents(4.35)).toBe(435);
  });

  it("rejects zero, negatives, three decimals and non-finite numbers", () => {
    for (const value of [0, -1, 1.999, Number.NaN, Infinity, 1e21]) {
      expect(jsonPriceToCents(value)).toBeNull();
    }
  });
});
