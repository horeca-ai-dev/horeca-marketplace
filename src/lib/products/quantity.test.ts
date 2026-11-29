import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_ORDER_QUANTITY } from "@/lib/schemas/product";
import {
  clampQuantity,
  maxQuantity,
  nextQuantity,
  previousQuantity,
} from "./quantity";

const SIX_BY_SIX = { minOrderQty: 6, orderStep: 6 };
const TWELVE_BY_FOUR = { minOrderQty: 12, orderStep: 4 };

describe("clampQuantity", () => {
  it("keeps a valid quantity", () => {
    expect(clampQuantity(18, SIX_BY_SIX)).toBe(18);
    expect(clampQuantity(16, TWELVE_BY_FOUR)).toBe(16);
  });

  it("rounds down to a multiple of the step", () => {
    expect(clampQuantity(17, SIX_BY_SIX)).toBe(12);
    expect(clampQuantity(15.9, TWELVE_BY_FOUR)).toBe(12);
  });

  it("never goes below the minimum", () => {
    expect(clampQuantity(0, SIX_BY_SIX)).toBe(6);
    expect(clampQuantity(-5, SIX_BY_SIX)).toBe(6);
    expect(clampQuantity(8, TWELVE_BY_FOUR)).toBe(12);
  });

  it("answers the minimum for something that is not a number", () => {
    expect(clampQuantity(Number.NaN, SIX_BY_SIX)).toBe(6);
    expect(clampQuantity(Number.POSITIVE_INFINITY, SIX_BY_SIX)).toBe(6);
  });

  it("stops at the last multiple of the step below the maximum", () => {
    expect(maxQuantity(SIX_BY_SIX)).toBe(99_996);
    expect(clampQuantity(1_000_000, SIX_BY_SIX)).toBe(99_996);
    expect(clampQuantity(50, { ...SIX_BY_SIX, max: 20 })).toBe(18);
  });

  it("allows only the minimum when even that is above the maximum", () => {
    expect(clampQuantity(50, { minOrderQty: 30, orderStep: 30, max: 20 })).toBe(
      30,
    );
  });
});

describe("nextQuantity / previousQuantity", () => {
  it("move by one step", () => {
    expect(nextQuantity(12, TWELVE_BY_FOUR)).toBe(16);
    expect(previousQuantity(16, TWELVE_BY_FOUR)).toBe(12);
  });

  it("stay at the ends", () => {
    expect(previousQuantity(12, TWELVE_BY_FOUR)).toBe(12);
    expect(nextQuantity(99_996, SIX_BY_SIX)).toBe(99_996);
  });
});

describe("quantity rules (properties)", () => {
  // A minimum that is a multiple of the step, as the database guarantees.
  const rules = fc
    .record({
      orderStep: fc.integer({ min: 1, max: 500 }),
      multiple: fc.integer({ min: 1, max: 50 }),
    })
    .map(({ orderStep, multiple }) => ({
      orderStep,
      minOrderQty: orderStep * multiple,
    }));
  const anyNumber = fc.double({ min: -1e7, max: 1e7, noNaN: true });

  it("the result is always orderable: on the step, between the minimum and the maximum", () => {
    fc.assert(
      fc.property(rules, anyNumber, (r, value) => {
        for (const q of [
          clampQuantity(value, r),
          nextQuantity(value, r),
          previousQuantity(value, r),
        ]) {
          expect(q % r.orderStep).toBe(0);
          expect(q).toBeGreaterThanOrEqual(r.minOrderQty);
          expect(q).toBeLessThanOrEqual(MAX_ORDER_QUANTITY);
        }
      }),
    );
  });

  it("clamping twice changes nothing, and never gives more than was typed above the minimum", () => {
    fc.assert(
      fc.property(rules, anyNumber, (r, value) => {
        const q = clampQuantity(value, r);
        expect(clampQuantity(q, r)).toBe(q);
        if (value >= r.minOrderQty) expect(q).toBeLessThanOrEqual(value);
      }),
    );
  });
});
