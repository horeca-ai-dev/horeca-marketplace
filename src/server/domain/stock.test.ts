import { describe, expect, it } from "vitest";
import { LOW_STOCK_THRESHOLD, stockBadgeOf } from "./stock";

describe("stockBadgeOf", () => {
  it("no cache row → unknown", () => {
    expect(stockBadgeOf(undefined)).toBe("unknown");
  });

  it("the supplier did not answer → unknown, whatever the quantity says", () => {
    expect(stockBadgeOf({ status: "unknown", availableQty: null })).toBe(
      "unknown",
    );
    expect(stockBadgeOf({ status: "unknown", availableQty: 50 })).toBe(
      "unknown",
    );
  });

  it("answered with 0 → out of stock", () => {
    expect(stockBadgeOf({ status: "ok", availableQty: 0 })).toBe(
      "out_of_stock",
    );
  });

  it("answered with 1 to 5 pieces → low stock (the threshold itself included)", () => {
    expect(LOW_STOCK_THRESHOLD).toBe(5);
    for (const qty of [1, 2, 5]) {
      expect(stockBadgeOf({ status: "ok", availableQty: qty })).toBe(
        "low_stock",
      );
    }
  });

  it("answered with more than 5 → in stock", () => {
    expect(stockBadgeOf({ status: "ok", availableQty: 6 })).toBe("in_stock");
    expect(stockBadgeOf({ status: "ok", availableQty: 100 })).toBe("in_stock");
  });

  it("answered ok without a quantity (the database forbids it) → unknown, not in stock", () => {
    expect(stockBadgeOf({ status: "ok", availableQty: null })).toBe("unknown");
  });
});
