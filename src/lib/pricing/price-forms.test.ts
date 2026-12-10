import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import type { HandledFailure } from "@/lib/actions/classify";
import {
  notLowerThanBase,
  pricingFailure,
  validateBuyerPrice,
  validateTierRows,
  type TierRow,
} from "./price-forms";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const TODAY = "2026-12-10";

const rows = (...pairs: [string, string][]): TierRow[] =>
  pairs.map(([minQuantity, price], id) => ({ id, minQuantity, price }));

/** Does `a.b.c` exist in the catalogue as a text? */
function hasMessage(key: string): boolean {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}

describe("validateTierRows", () => {
  it("no rows: an empty list, which removes every tier", () => {
    expect(validateTierRows(PRODUCT, [])).toEqual({
      ok: true,
      input: { productId: PRODUCT, tiers: [] },
    });
  });

  it("reads quantities and prices written with a decimal comma", () => {
    expect(
      validateTierRows(PRODUCT, rows(["3", "275,00"], [" 10 ", "1.259,5"])),
    ).toEqual({
      ok: true,
      input: {
        productId: PRODUCT,
        tiers: [
          { minQuantity: 3, unitPriceCents: 27_500 },
          { minQuantity: 10, unitPriceCents: 125_950 },
        ],
      },
    });
  });

  it("a quantity must be a whole number from 2 to the largest order quantity", () => {
    for (const bad of ["", "1", "0", "-3", "2,5", "1.000", "abc", "100001"]) {
      const result = validateTierRows(PRODUCT, rows([bad, "10,00"]));
      expect(result, bad).toEqual({
        ok: false,
        errors: {
          0: {
            minQuantity: "products.prices.tiers.errors.minQuantity.invalid",
          },
        },
      });
    }
    expect(validateTierRows(PRODUCT, rows(["100000", "10,00"])).ok).toBe(true);
  });

  it("marks the second row of two that start at the same quantity", () => {
    expect(
      validateTierRows(PRODUCT, rows(["3", "275,00"], ["3", "270,00"])),
    ).toEqual({
      ok: false,
      errors: {
        1: {
          minQuantity: "products.prices.tiers.errors.minQuantity.duplicate",
        },
      },
    });
  });

  it("a price must be an amount within the range; a half-typed row is an error", () => {
    const result = validateTierRows(
      PRODUCT,
      rows(["3", ""], ["4", "275.50"], ["5", "0"], ["6", "1000000,01"]),
    );
    expect(result).toEqual({
      ok: false,
      errors: {
        0: { price: "products.form.errors.price.required" },
        1: { price: "products.form.errors.price.invalid" },
        2: { price: "products.form.errors.price.range" },
        3: { price: "products.form.errors.price.range" },
      },
    });
  });

  it("refuses more rows than the schema allows", () => {
    const six = rows(
      ["2", "9,00"],
      ["3", "8,00"],
      ["4", "7,00"],
      ["5", "6,00"],
      ["6", "5,00"],
      ["7", "4,00"],
    );
    expect(validateTierRows(PRODUCT, six).ok).toBe(false);
    expect(validateTierRows(PRODUCT, six.slice(0, 5)).ok).toBe(true);
  });
});

describe("notLowerThanBase", () => {
  it("is true only for a valid amount at or above the base price", () => {
    expect(notLowerThanBase("289,00", 28_900)).toBe(true);
    expect(notLowerThanBase("300", 28_900)).toBe(true);
    expect(notLowerThanBase("288,99", 28_900)).toBe(false);
    expect(notLowerThanBase("", 28_900)).toBe(false);
    expect(notLowerThanBase("abc", 28_900)).toBe(false);
  });
});

describe("validateBuyerPrice", () => {
  const values = {
    buyerOrgId: "org-buyer-hotel",
    price: "699,00",
    validFrom: "2026-12-01",
    validTo: "",
  };

  it("an open-ended price: validTo is null", () => {
    expect(validateBuyerPrice(PRODUCT, values, TODAY)).toEqual({
      ok: true,
      input: {
        productId: PRODUCT,
        buyerOrgId: "org-buyer-hotel",
        unitPriceCents: 69_900,
        validFrom: "2026-12-01",
        validTo: null,
      },
    });
  });

  it("a period that ends today or later is accepted (both days included)", () => {
    const result = validateBuyerPrice(
      PRODUCT,
      { ...values, validTo: TODAY },
      TODAY,
    );
    expect(result.ok && result.input.validTo).toBe(TODAY);
  });

  it("every empty field is named", () => {
    expect(
      validateBuyerPrice(
        PRODUCT,
        { buyerOrgId: "", price: "", validFrom: "", validTo: "" },
        TODAY,
      ),
    ).toEqual({
      ok: false,
      errors: {
        buyerOrgId: "products.prices.buyerPrices.errors.buyerOrgId.required",
        price: "products.form.errors.price.required",
        validFrom: "products.prices.buyerPrices.errors.validFrom.required",
      },
    });
  });

  it("an end before the start, an end that has passed, and dates that are not dates", () => {
    const errorsOf = (change: Partial<typeof values>) => {
      const result = validateBuyerPrice(
        PRODUCT,
        { ...values, ...change },
        TODAY,
      );
      return result.ok ? {} : result.errors;
    };
    expect(
      errorsOf({ validFrom: "2026-12-20", validTo: "2026-12-19" }),
    ).toEqual({
      validTo: "products.prices.buyerPrices.errors.validTo.beforeStart",
    });
    expect(errorsOf({ validTo: "2026-12-09" })).toEqual({
      validTo: "products.prices.buyerPrices.errors.validTo.passed",
    });
    expect(errorsOf({ validFrom: "01.12.2026" })).toEqual({
      validFrom: "products.prices.buyerPrices.errors.validFrom.invalid",
    });
    expect(errorsOf({ validTo: "2026-02-30" })).toEqual({
      validTo: "products.prices.buyerPrices.errors.validTo.invalid",
    });
  });
});

describe("pricingFailure", () => {
  const FAILURES: HandledFailure[] = [
    { code: "VALIDATION", source: "schema", fieldErrors: {} },
    {
      code: "VALIDATION",
      source: "domain",
      fieldErrors: { validTo: ["The end date has already passed."] },
    },
    { code: "NOT_FOUND" },
    { code: "FORBIDDEN" },
    { code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" },
    { code: "CONFLICT", reason: "BUYER_PRICE_AGREEMENT_REQUIRED" },
    { code: "CONFLICT", reason: "BUYER_PRICE_OVERLAP" },
    { code: "CONFLICT", reason: undefined },
    { code: "NETWORK" },
    { code: "INTERNAL" },
  ];

  it("every failure has a text in the catalogue", () => {
    for (const failure of FAILURES) {
      const { key, fields } = pricingFailure(failure);
      expect(hasMessage(key), key).toBe(true);
      for (const fieldKey of Object.values(fields)) {
        expect(hasMessage(fieldKey), fieldKey).toBe(true);
      }
    }
  });

  it("the domain's passed end date marks the field", () => {
    expect(pricingFailure(FAILURES[1]!)).toEqual({
      key: "products.prices.errors.validation",
      fields: { validTo: "products.prices.buyerPrices.errors.validTo.passed" },
      stale: false,
    });
  });

  it("the two buyer-price conflicts keep the dialog open; the others ask for a fresh page", () => {
    const stale = (failure: HandledFailure) => pricingFailure(failure).stale;
    expect(stale({ code: "CONFLICT", reason: "BUYER_PRICE_OVERLAP" })).toBe(
      false,
    );
    expect(
      stale({ code: "CONFLICT", reason: "BUYER_PRICE_AGREEMENT_REQUIRED" }),
    ).toBe(false);
    expect(stale({ code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" })).toBe(
      true,
    );
    expect(stale({ code: "CONFLICT", reason: undefined })).toBe(true);
    expect(stale({ code: "NOT_FOUND" })).toBe(true);
    expect(stale({ code: "NETWORK" })).toBe(false);
  });

  it("an overlap and a missing contract use the texts written for them", () => {
    expect(
      pricingFailure({ code: "CONFLICT", reason: "BUYER_PRICE_OVERLAP" }).key,
    ).toBe("errors.conflict.reason.BUYER_PRICE_OVERLAP");
  });
});

describe("every field error key of the forms has a text", () => {
  it.each([
    "products.prices.tiers.errors.minQuantity.invalid",
    "products.prices.tiers.errors.minQuantity.duplicate",
    "products.form.errors.price.required",
    "products.form.errors.price.invalid",
    "products.form.errors.price.range",
    "products.prices.buyerPrices.errors.buyerOrgId.required",
    "products.prices.buyerPrices.errors.validFrom.required",
    "products.prices.buyerPrices.errors.validFrom.invalid",
    "products.prices.buyerPrices.errors.validTo.invalid",
    "products.prices.buyerPrices.errors.validTo.beforeStart",
    "products.prices.buyerPrices.errors.validTo.passed",
  ])("%s", (key) => {
    expect(hasMessage(key)).toBe(true);
  });
});
