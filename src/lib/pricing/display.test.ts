import { describe, expect, it } from "vitest";
import { cartPriceNote, formatIsoDate, productPriceDisplay } from "./display";

const TIERS = [
  { minQuantity: 10, unitPriceCents: 25_900 },
  { minQuantity: 3, unitPriceCents: 27_500 },
];

describe("productPriceDisplay", () => {
  it("no tiers and no own price: the base price, nothing else", () => {
    expect(
      productPriceDisplay({
        basePriceCents: 28_900,
        priceTiers: [],
        yourPrice: null,
      }),
    ).toEqual({
      unitPriceCents: 28_900,
      isYourPrice: false,
      basePriceCents: null,
      validTo: null,
      tiers: [],
    });
  });

  it("tiers only: the base price with the tiers, lowest quantity first", () => {
    const display = productPriceDisplay({
      basePriceCents: 28_900,
      priceTiers: TIERS,
      yourPrice: null,
    });
    expect(display.unitPriceCents).toBe(28_900);
    expect(display.isYourPrice).toBe(false);
    expect(display.tiers.map((t) => t.minQuantity)).toEqual([3, 10]);
    // The caller's list is not reordered.
    expect(TIERS[0]!.minQuantity).toBe(10);
  });

  it("an own price: it is the price, the base price is stated, with the last day", () => {
    expect(
      productPriceDisplay({
        basePriceCents: 74_900,
        priceTiers: [],
        yourPrice: { unitPriceCents: 69_900, validTo: "2026-12-31" },
      }),
    ).toEqual({
      unitPriceCents: 69_900,
      isYourPrice: true,
      basePriceCents: 74_900,
      validTo: "2026-12-31",
      tiers: [],
    });
  });

  it("an own price hides the tiers, even a cheaper one (buyer > tier)", () => {
    const display = productPriceDisplay({
      basePriceCents: 28_900,
      priceTiers: TIERS,
      yourPrice: { unitPriceCents: 28_000, validTo: null },
    });
    expect(display.unitPriceCents).toBe(28_000);
    expect(display.tiers).toEqual([]);
    expect(display.validTo).toBeNull();
  });
});

describe("cartPriceNote", () => {
  it("a base-price line has no note", () => {
    expect(
      cartPriceNote({
        priceSource: "base",
        unitPriceCents: 28_900,
        basePriceCents: 28_900,
      }),
    ).toBeNull();
  });

  it("a tier or an own price names its source and the base price", () => {
    expect(
      cartPriceNote({
        priceSource: "tier",
        unitPriceCents: 27_500,
        basePriceCents: 28_900,
      }),
    ).toEqual({ source: "tier", basePriceCents: 28_900 });
    expect(
      cartPriceNote({
        priceSource: "buyer",
        unitPriceCents: 69_900,
        basePriceCents: 74_900,
      }),
    ).toEqual({ source: "buyer", basePriceCents: 74_900 });
  });

  it("does not repeat a base price that is the same amount", () => {
    expect(
      cartPriceNote({
        priceSource: "buyer",
        unitPriceCents: 74_900,
        basePriceCents: 74_900,
      }),
    ).toEqual({ source: "buyer", basePriceCents: null });
  });
});

describe("formatIsoDate", () => {
  it("writes a calendar date the Montenegrin way", () => {
    expect(formatIsoDate("2026-12-01")).toBe("01.12.2026");
    expect(formatIsoDate("2027-01-31")).toBe("31.01.2027");
  });

  it("returns anything else as it came", () => {
    expect(formatIsoDate("31.12.2026")).toBe("31.12.2026");
    expect(formatIsoDate("")).toBe("");
  });
});
