import { describe, expect, it } from "vitest";
import {
  MAX_PRICE_TIERS,
  createBuyerPriceSchema,
  deleteBuyerPriceSchema,
  setPriceTiersSchema,
} from "./pricing";
import { MAX_ORDER_QUANTITY } from "./product";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const tier = (minQuantity: number, unitPriceCents = 900) => ({
  minQuantity,
  unitPriceCents,
});

describe("setPriceTiersSchema", () => {
  it("accepts up to five tiers in any order, and an empty list (= no tiers)", () => {
    expect(
      setPriceTiersSchema.safeParse({
        productId: PRODUCT,
        tiers: [
          tier(50),
          tier(2),
          tier(10),
          tier(100),
          tier(MAX_ORDER_QUANTITY),
        ],
      }).success,
    ).toBe(true);
    expect(
      setPriceTiersSchema.safeParse({ productId: PRODUCT, tiers: [] }).success,
    ).toBe(true);
  });

  it("refuses a sixth tier", () => {
    const tiers = Array.from({ length: MAX_PRICE_TIERS + 1 }, (_, i) =>
      tier(i + 2),
    );
    expect(
      setPriceTiersSchema.safeParse({ productId: PRODUCT, tiers }).success,
    ).toBe(false);
  });

  it("refuses two tiers that start at the same quantity", () => {
    const result = setPriceTiersSchema.safeParse({
      productId: PRODUCT,
      tiers: [tier(10, 900), tier(10, 800)],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["tiers"]);
  });

  it.each([
    ["a tier from 1 piece (that is the base price)", tier(1)],
    ["more than the order maximum", tier(MAX_ORDER_QUANTITY + 1)],
    ["a fractional quantity", tier(2.5)],
    ["a price of 0", tier(10, 0)],
    ["a fractional price", tier(10, 99.5)],
    ["a price above the ceiling", tier(10, 100_000_001)],
  ])("refuses %s", (_, bad) => {
    expect(
      setPriceTiersSchema.safeParse({ productId: PRODUCT, tiers: [bad] })
        .success,
    ).toBe(false);
  });

  it("refuses unknown keys and a malformed product id", () => {
    expect(
      setPriceTiersSchema.safeParse({
        productId: PRODUCT,
        tiers: [{ ...tier(10), id: "x" }],
      }).success,
    ).toBe(false);
    expect(
      setPriceTiersSchema.safeParse({
        productId: PRODUCT,
        tiers: [],
        supplierOrgId: "x",
      }).success,
    ).toBe(false);
    expect(
      setPriceTiersSchema.safeParse({ productId: "abc", tiers: [] }).success,
    ).toBe(false);
  });
});

describe("createBuyerPriceSchema", () => {
  const valid = {
    productId: PRODUCT,
    buyerOrgId: "buyerOrg123",
    unitPriceCents: 850,
    validFrom: "2026-12-10",
    validTo: "2026-12-31",
  };

  it("accepts a period, a one-day period and an open end", () => {
    expect(createBuyerPriceSchema.safeParse(valid).success).toBe(true);
    expect(
      createBuyerPriceSchema.safeParse({ ...valid, validTo: "2026-12-10" })
        .success,
    ).toBe(true);
    expect(
      createBuyerPriceSchema.safeParse({ ...valid, validTo: null }).success,
    ).toBe(true);
  });

  it("refuses an end before the start, on validTo", () => {
    const result = createBuyerPriceSchema.safeParse({
      ...valid,
      validTo: "2026-12-09",
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["validTo"]);
  });

  it.each([
    ["a date with a time", { validFrom: "2026-12-10T00:00:00Z" }],
    ["an impossible date", { validFrom: "2026-02-30" }],
    ["a missing end (null is the open end)", { validTo: undefined }],
    ["an empty buyer", { buyerOrgId: "" }],
    ["a price of 0", { unitPriceCents: 0 }],
    ["an unknown key", { supplierOrgId: "x" }],
  ])("refuses %s", (_, over) => {
    expect(
      createBuyerPriceSchema.safeParse({ ...valid, ...over }).success,
    ).toBe(false);
  });
});

describe("deleteBuyerPriceSchema", () => {
  it("takes one uuid and nothing else", () => {
    expect(
      deleteBuyerPriceSchema.safeParse({ buyerPriceId: PRODUCT }).success,
    ).toBe(true);
    expect(
      deleteBuyerPriceSchema.safeParse({ buyerPriceId: "1" }).success,
    ).toBe(false);
    expect(
      deleteBuyerPriceSchema.safeParse({ buyerPriceId: PRODUCT, x: 1 }).success,
    ).toBe(false);
  });
});
