import { describe, expect, it } from "vitest";
import { parseStockAnswer, SupplierApiError } from "./stock-api";

describe("parseStockAnswer (the supplier's answer is external input)", () => {
  it("reads SKU → available quantity; extra fields are ignored", () => {
    expect(
      parseStockAnswer([
        { sku: "A-1", available: 0, updatedAt: "2026-11-29T10:00:00Z" },
        { sku: "A-2", available: 12 },
      ]),
    ).toEqual(
      new Map([
        ["A-1", 0],
        ["A-2", 12],
      ]),
    );
  });

  it("refuses anything else: not a list, a negative or fractional quantity, a missing SKU", () => {
    for (const body of [
      null,
      { sku: "A-1", available: 1 },
      [{ sku: "A-1", available: -1 }],
      [{ sku: "A-1", available: 1.5 }],
      [{ sku: "A-1", available: "5" }],
      [{ available: 5 }],
      [{ sku: "", available: 5 }],
    ]) {
      expect(() => parseStockAnswer(body)).toThrow(SupplierApiError);
    }
  });
});
