import { describe, expect, it } from "vitest";
import type { AgreementRecord } from "@/lib/schemas/agreement";
import { toRequestRow } from "./to-view";

const record: AgreementRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  buyerOrgId: "buyer-org",
  buyerName: "Kafe Bar Lipa d.o.o.",
  supplierOrgId: "supplier-org",
  supplierName: "Stolni Servis d.o.o.",
  status: "requested",
  paymentTermDays: null,
  buyerNote: "Poručujemo jednom sedmično.",
  supplierNote: null,
  requestedAt: "2026-12-01T10:30:00.000Z",
  decidedAt: null,
  endedAt: null,
};

describe("toRequestRow", () => {
  it("keeps only what the inbox shows, with the date as DD.MM.YYYY", () => {
    expect(toRequestRow(record)).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      buyerName: "Kafe Bar Lipa d.o.o.",
      buyerNote: "Poručujemo jednom sedmično.",
      requestedDate: "01.12.2026",
    });
  });

  it("formats the date in the app's time zone, not in UTC", () => {
    // 23:30 UTC on 30.11 is already 01.12 in Podgorica (UTC+1 in winter).
    expect(
      toRequestRow({ ...record, requestedAt: "2026-11-30T23:30:00.000Z" })
        .requestedDate,
    ).toBe("01.12.2026");
  });

  it("passes a missing note on as null", () => {
    expect(toRequestRow({ ...record, buyerNote: null }).buyerNote).toBeNull();
  });
});
