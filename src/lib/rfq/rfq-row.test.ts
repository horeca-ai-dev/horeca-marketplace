import { describe, expect, it } from "vitest";
import type { RfqQuoteView, RfqSummary } from "@/lib/schemas/rfq";
import { formatRfqDay, toComparisonRows, toRfqRow } from "./rfq-row";

const RFQ_ID = "00000000-0000-4000-8000-000000000001";
const QUOTE_A = "00000000-0000-4000-8000-00000000000a";
const QUOTE_B = "00000000-0000-4000-8000-00000000000b";

const summary: RfqSummary = {
  id: RFQ_ID,
  number: "RFQ-2026-000001",
  title: "Salvete 33 × 33 cm",
  quantity: 500,
  unit: "pack",
  quotesDueOn: "2026-12-20",
  status: "open",
  acceptingQuotes: true,
  buyerName: "Hotel Adriatik d.o.o.",
  quoteCount: 2,
  createdAt: "2026-12-11T09:30:00.000Z",
};

const quote = (
  id: string,
  supplierOrgId: string,
  over: Partial<RfqQuoteView> = {},
): RfqQuoteView => ({
  id,
  rfqId: RFQ_ID,
  supplierOrgId,
  supplierName: `Supplier ${supplierOrgId}`,
  unitPriceCents: 1250,
  vatRateBps: 2100,
  quantity: 500,
  netCents: 625_000,
  vatCents: 131_250,
  grossCents: 756_250,
  leadTimeDays: 3,
  validUntil: "2026-12-31",
  note: null,
  state: "submitted",
  submittedAt: "2026-12-12T08:00:00.000Z",
  acceptModes: ["platform"],
  ...over,
});

describe("toRfqRow", () => {
  it("keeps what the table shows and formats the last day", () => {
    expect(toRfqRow(summary)).toEqual({
      id: RFQ_ID,
      number: "RFQ-2026-000001",
      title: "Salvete 33 × 33 cm",
      buyerName: "Hotel Adriatik d.o.o.",
      quantity: 500,
      unit: "pack",
      dueDate: "20.12.2026",
      status: "open",
      duePassed: false,
      quoteCount: 2,
    });
  });

  it("marks an open RFQ whose last day has passed", () => {
    expect(toRfqRow({ ...summary, acceptingQuotes: false }).duePassed).toBe(
      true,
    );
  });

  it("does not mark a closed RFQ: closed already says that no quotes come", () => {
    expect(
      toRfqRow({ ...summary, status: "closed", acceptingQuotes: false })
        .duePassed,
    ).toBe(false);
  });
});

describe("formatRfqDay", () => {
  it("is the day in Podgorica, not in UTC", () => {
    // 23:30 UTC on the 11th is 00:30 on the 12th in Podgorica (UTC+1 in December).
    expect(formatRfqDay("2026-12-11T23:30:00.000Z")).toBe("12.12.2026");
  });
});

describe("toComparisonRows", () => {
  const invitedSuppliers = [
    { orgId: "a", name: "Gastro Oprema d.o.o.", quoted: true },
    { orgId: "b", name: "Stolni Servis d.o.o.", quoted: false },
  ];

  it("has one row per invited supplier, with its quote or none", () => {
    const rows = toComparisonRows({
      invitedSuppliers,
      quotes: [quote(QUOTE_A, "a", { note: "Isporuka paletom." })],
    });
    expect(rows.map((r) => r.supplierName)).toEqual([
      "Gastro Oprema d.o.o.",
      "Stolni Servis d.o.o.",
    ]);
    expect(rows[0]?.quote).toEqual({
      id: QUOTE_A,
      unitPriceCents: 1250,
      vatRateBps: 2100,
      netCents: 625_000,
      vatCents: 131_250,
      grossCents: 756_250,
      leadTimeDays: 3,
      validUntil: "31.12.2026",
      note: "Isporuka paletom.",
      state: "submitted",
      acceptModes: ["platform"],
    });
    expect(rows[1]?.quote).toBeNull();
  });

  it("never drops a quote, even one whose supplier is not listed as invited", () => {
    const rows = toComparisonRows({
      invitedSuppliers,
      quotes: [quote(QUOTE_B, "z")],
    });
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({
      supplierOrgId: "z",
      supplierName: "Supplier z",
    });
    expect(rows[2]?.quote?.id).toBe(QUOTE_B);
  });

  it("is empty for an RFQ without invited suppliers and quotes", () => {
    expect(toComparisonRows({ invitedSuppliers: [], quotes: [] })).toEqual([]);
  });
});
