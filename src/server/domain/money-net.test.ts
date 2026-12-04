import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { lineAmounts, netFromGrossCents } from "./money";

describe("netFromGrossCents (D13-A3: a shop's gross price → our net price)", () => {
  it.each([
    // gross, rate, net — 12100 / 1.21 is exact; the others round half-up
    [12100, 2100, 10000],
    [5525, 2100, 4566], // 4566.12…
    [99, 2100, 82], // 81.818… → 82
    [121, 2100, 100],
    [1000, 0, 1000],
    [0, 2100, 0],
  ])("%i cents at %i bps → %i", (gross, rate, net) => {
    expect(netFromGrossCents(gross, rate)).toBe(net);
  });

  it("rounds an exact half up", () => {
    // 1 × 10000 / 20000 = 0.5 → 1 at a rate of 100 % (10000 bps); 3 × 10000 / 20000 = 1.5 → 2
    expect(netFromGrossCents(1, 10_000)).toBe(1);
    expect(netFromGrossCents(3, 10_000)).toBe(2);
  });

  it("adding the VAT back gives the gross to within one cent", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000_000 }),
        fc.constantFrom(2100, 1500, 700, 0),
        (gross, rate) => {
          const net = netFromGrossCents(gross, rate);
          expect(net).toBeGreaterThanOrEqual(1);
          const back = lineAmounts({
            unitPriceCents: net,
            quantity: 1,
            vatRateBps: rate,
          }).grossCents;
          expect(Math.abs(back - gross)).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it("rejects negative or fractional amounts and rates outside 0–10000 bps", () => {
    expect(() => netFromGrossCents(-1, 2100)).toThrow(RangeError);
    expect(() => netFromGrossCents(1.5, 2100)).toThrow(RangeError);
    expect(() => netFromGrossCents(100, 10_001)).toThrow(RangeError);
  });
});
