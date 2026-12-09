import { describe, expect, it } from "vitest";
import {
  HIGHEST_PRICE,
  MODEL_PRICES,
  capMicroUsd,
  costMicroUsd,
  priceOf,
} from "./pricing";

describe("AI pricing", () => {
  it("prices a Claude Opus 5.5 call in µUSD: $4 / $20 per million tokens", () => {
    // 1500 × 4 µUSD + 1200 × 20 µUSD = 6000 + 24000
    expect(costMicroUsd(priceOf("claude-opus-5-5")!, 1500, 1200)).toBe(30_000);
  });

  it("rounds up, never down (the cap is never under-counted)", () => {
    // Haiku 5.5: 0.1 µUSD per input token → 1 token costs 0.1 µUSD → 1
    expect(costMicroUsd(priceOf("claude-haiku-5-5")!, 1, 0)).toBe(1);
    expect(costMicroUsd(priceOf("claude-haiku-5-5")!, 0, 0)).toBe(0);
  });

  it("knows only the listed models — no prefix matching, no prototype keys", () => {
    expect(priceOf("claude-opus-5-5-20260401")).toBeNull();
    expect(priceOf("toString")).toBeNull();
  });

  it("the highest price is at least every listed one", () => {
    for (const price of Object.values(MODEL_PRICES)) {
      expect(HIGHEST_PRICE.inputCentsPerMTok).toBeGreaterThanOrEqual(
        price.inputCentsPerMTok,
      );
      expect(HIGHEST_PRICE.outputCentsPerMTok).toBeGreaterThanOrEqual(
        price.outputCentsPerMTok,
      );
    }
  });

  it("refuses negative or fractional token counts", () => {
    const price = priceOf("claude-opus-5-5")!;
    expect(() => costMicroUsd(price, -1, 0)).toThrow();
    expect(() => costMicroUsd(price, 0, 1.5)).toThrow();
  });

  it("turns the cap in US cents into µUSD", () => {
    expect(capMicroUsd(200)).toBe(2_000_000);
  });
});
