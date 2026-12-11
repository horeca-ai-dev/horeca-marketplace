import { describe, expect, it } from "vitest";
import {
  RFQ_MAX_SUPPLIERS,
  RFQ_TITLE_MAX,
  acceptRfqQuoteSchema,
  createRfqSchema,
  listRfqsSchema,
  submitRfqQuoteSchema,
} from "./rfq";

const LOCATION = "11111111-1111-4111-8111-111111111111";
const RFQ = "22222222-2222-4222-8222-222222222222";

const rfq = {
  title: "Inox kolica za posluživanje",
  quantity: 10,
  unit: "piece",
  quotesDueOn: "2026-12-20",
  deliveryLocationId: LOCATION,
  supplierOrgIds: ["supplier-a"],
};

const quote = {
  rfqId: RFQ,
  unitPriceCents: 15_900,
  vatRateBps: 2100,
  leadTimeDays: 7,
  validUntil: "2026-12-31",
};

describe("createRfqSchema", () => {
  it("accepts a minimal RFQ and trims the title", () => {
    const parsed = createRfqSchema.parse({ ...rfq, title: "  Kolica  " });
    expect(parsed.title).toBe("Kolica");
    expect(parsed.description).toBeUndefined();
  });

  it("needs 1 to RFQ_MAX_SUPPLIERS suppliers, each once", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `s-${i}`);
    expect(
      createRfqSchema.safeParse({ ...rfq, supplierOrgIds: [] }).success,
    ).toBe(false);
    expect(
      createRfqSchema.safeParse({
        ...rfq,
        supplierOrgIds: ids(RFQ_MAX_SUPPLIERS),
      }).success,
    ).toBe(true);
    expect(
      createRfqSchema.safeParse({
        ...rfq,
        supplierOrgIds: ids(RFQ_MAX_SUPPLIERS + 1),
      }).success,
    ).toBe(false);
    expect(
      createRfqSchema.safeParse({ ...rfq, supplierOrgIds: ["s-1", "s-1"] })
        .success,
    ).toBe(false);
  });

  it("refuses an empty or too long title, quantity 0, an unknown unit, a malformed date", () => {
    for (const bad of [
      { title: "   " },
      { title: "x".repeat(RFQ_TITLE_MAX + 1) },
      { quantity: 0 },
      { quantity: 1.5 },
      { unit: "pallet" },
      { quotesDueOn: "20.12.2026" },
      { deliveryLocationId: "not-a-uuid" },
    ]) {
      expect(
        createRfqSchema.safeParse({ ...rfq, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("never takes the buyer from the input (no mass assignment)", () => {
    expect(
      createRfqSchema.safeParse({ ...rfq, buyerOrgId: "buyer-x" }).success,
    ).toBe(false);
  });
});

describe("submitRfqQuoteSchema", () => {
  it("accepts a quote; the note is optional", () => {
    expect(submitRfqQuoteSchema.parse(quote).note).toBeUndefined();
  });

  it("refuses a price of 0, a negative lead time, a VAT rate above 100 %", () => {
    for (const bad of [
      { unitPriceCents: 0 },
      { unitPriceCents: 10.5 },
      { leadTimeDays: -1 },
      { vatRateBps: 10_001 },
      { validUntil: "tomorrow" },
    ]) {
      expect(
        submitRfqQuoteSchema.safeParse({ ...quote, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("has no quantity: the RFQ's quantity is fixed", () => {
    expect(
      submitRfqQuoteSchema.safeParse({ ...quote, quantity: 5 }).success,
    ).toBe(false);
  });
});

describe("acceptRfqQuoteSchema", () => {
  it("takes the quote and a purchase mode only", () => {
    expect(
      acceptRfqQuoteSchema.safeParse({ quoteId: RFQ, mode: "direct" }).success,
    ).toBe(true);
    expect(
      acceptRfqQuoteSchema.safeParse({ quoteId: RFQ, mode: "card" }).success,
    ).toBe(false);
    expect(
      acceptRfqQuoteSchema.safeParse({
        quoteId: RFQ,
        mode: "platform",
        unitPriceCents: 1,
      }).success,
    ).toBe(false);
  });
});

describe("listRfqsSchema", () => {
  it("defaults to the first page of 25", () => {
    expect(listRfqsSchema.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(listRfqsSchema.safeParse({ status: "expired" }).success).toBe(false);
  });
});
