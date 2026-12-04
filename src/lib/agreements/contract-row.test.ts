import { describe, expect, it } from "vitest";
import type { AgreementRecord } from "@/lib/schemas/agreement";
import { toContractRow } from "./contract-row";

const record: AgreementRecord = {
  id: "00000000-0000-4000-8000-000000000001",
  buyerOrgId: "buyer-org",
  buyerName: "Kafe Bar Lipa d.o.o.",
  supplierOrgId: "supplier-org",
  supplierName: "Stolni Servis d.o.o.",
  status: "active",
  paymentTermDays: 15,
  buyerNote: "Poručujemo jednom sedmično.",
  supplierNote: "Dostava utorkom.",
  requestedAt: "2026-12-01T10:30:00.000Z",
  decidedAt: "2026-12-02T09:00:00.000Z",
  endedAt: null,
};

describe("toContractRow", () => {
  it("keeps only what the tables show, with dates as DD.MM.YYYY and no organization ids", () => {
    expect(toContractRow(record)).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      buyerName: "Kafe Bar Lipa d.o.o.",
      supplierName: "Stolni Servis d.o.o.",
      status: "active",
      buyerNote: "Poručujemo jednom sedmično.",
      paymentTermDays: 15,
      requestedDate: "01.12.2026",
      endedDate: null,
    });
  });

  it("formats the dates in the app's time zone, not in UTC", () => {
    // 23:30 UTC on 30.11 is already 01.12 in Podgorica (UTC+1 in winter).
    const row = toContractRow({
      ...record,
      status: "ended",
      requestedAt: "2026-11-30T23:30:00.000Z",
      endedAt: "2026-12-03T23:15:00.000Z",
    });
    expect(row.requestedDate).toBe("01.12.2026");
    expect(row.endedDate).toBe("04.12.2026");
  });

  it("passes a missing note and term on as null", () => {
    const row = toContractRow({
      ...record,
      buyerNote: null,
      paymentTermDays: null,
    });
    expect(row.buyerNote).toBeNull();
    expect(row.paymentTermDays).toBeNull();
  });
});
