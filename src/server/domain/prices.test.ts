import { describe, expect, it } from "vitest";
import { LIST_PRICE_SOURCES } from "@/lib/schemas/pricing";
import { priceSource } from "@/server/db/schema";
import { buyerPriceState } from "./prices";

describe("LIST_PRICE_SOURCES", () => {
  it("are values of the order line's price_source enum, without rfq", () => {
    const enumValues: readonly string[] = priceSource.enumValues;
    for (const source of LIST_PRICE_SOURCES) {
      expect(enumValues).toContain(source);
    }
    expect(LIST_PRICE_SOURCES).not.toContain("rfq");
  });
});

describe("buyerPriceState", () => {
  it.each([
    ["2026-12-11", "2026-12-31", "2026-12-10", "upcoming"],
    ["2026-12-10", "2026-12-31", "2026-12-10", "current"], // the first day counts
    ["2026-12-01", "2026-12-10", "2026-12-10", "current"], // the last day counts
    ["2026-12-01", "2026-12-09", "2026-12-10", "ended"],
    ["2026-12-01", null, "2030-01-01", "current"], // open-ended
    ["2026-12-10", "2026-12-10", "2026-12-10", "current"], // a one-day period
    ["2026-09-30", "2026-10-01", "2026-10-02", "ended"], // month boundary as text
  ] as const)("%s … %s on %s → %s", (validFrom, validTo, today, expected) => {
    expect(buyerPriceState(validFrom, validTo, today)).toBe(expected);
  });
});
