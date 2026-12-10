/**
 * The S1 precedence (ADR 017), pure: buyer price > the highest tier the line's quantity reaches > base. The database
 * side (which tiers and buyer prices the actor may see, the validity window) is in the integration tests
 * (`prices.test.ts`, `place-order.test.ts` → "S1 prices").
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { PriceTier } from "@/lib/schemas/pricing";
import { pickUnitPrice } from "./pricing";

const TIERS: PriceTier[] = [
  { minQuantity: 50, unitPriceCents: 800 },
  { minQuantity: 10, unitPriceCents: 900 },
];
const line = (quantity: number) => ({ basePriceCents: 1000, quantity });

describe("pickUnitPrice", () => {
  it.each([
    [1, null, 1000, "base"],
    [9, null, 1000, "base"],
    [10, null, 900, "tier"],
    [49, null, 900, "tier"],
    [50, null, 800, "tier"],
    [100_000, null, 800, "tier"],
    // The buyer price wins, even where a tier would be cheaper (800 < 850).
    [1, 850, 850, "buyer"],
    [50, 850, 850, "buyer"],
  ] as const)(
    "quantity %i, buyer price %s → %i (%s)",
    (quantity, buyer, cents, source) => {
      expect(pickUnitPrice(line(quantity), TIERS, buyer)).toEqual({
        unitPriceCents: cents,
        source,
      });
    },
  );

  it("no tiers and no buyer price → the base price, whatever the quantity (the MVP behaviour)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000_000 }),
        (quantity, basePriceCents) => {
          expect(pickUnitPrice({ basePriceCents, quantity }, [], null)).toEqual(
            { unitPriceCents: basePriceCents, source: "base" },
          );
        },
      ),
    );
  });

  it("property: the precedence holds for any tiers in any order", () => {
    const tiers = fc.uniqueArray(
      fc.record({
        minQuantity: fc.integer({ min: 2, max: 200 }),
        unitPriceCents: fc.integer({ min: 1, max: 100_000 }),
      }),
      { maxLength: 5, selector: (t) => t.minQuantity },
    );
    fc.assert(
      fc.property(
        tiers,
        fc.integer({ min: 1, max: 250 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.option(fc.integer({ min: 1, max: 100_000 })),
        (list, quantity, basePriceCents, buyer) => {
          const got = pickUnitPrice({ basePriceCents, quantity }, list, buyer);
          // The same answer whatever the order of the tiers.
          expect(
            pickUnitPrice(
              { basePriceCents, quantity },
              [...list].reverse(),
              buyer,
            ),
          ).toEqual(got);
          if (buyer !== null) {
            expect(got).toEqual({ unitPriceCents: buyer, source: "buyer" });
            return;
          }
          const reached = list.filter((t) => t.minQuantity <= quantity);
          if (reached.length === 0) {
            expect(got).toEqual({
              unitPriceCents: basePriceCents,
              source: "base",
            });
            return;
          }
          const highest = reached.reduce((a, b) =>
            b.minQuantity > a.minQuantity ? b : a,
          );
          expect(got).toEqual({
            unitPriceCents: highest.unitPriceCents,
            source: "tier",
          });
        },
      ),
    );
  });
});
