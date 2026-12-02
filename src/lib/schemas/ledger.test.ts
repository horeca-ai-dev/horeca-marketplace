import { describe, expect, it } from "vitest";
import {
  getOwnLedgerSchema,
  getSupplierLedgerSchema,
  MAX_LEDGER_AMOUNT_CENTS,
  recordAdjustmentSchema,
  recordCommissionPaymentSchema,
  recordPayoutSchema,
  setDefaultCommissionRateSchema,
} from "./ledger";

const supplierId = "supplierAAAAAAAAAAAAAAAAAAAAAAAA";

describe("ledger schemas", () => {
  it("paging defaults to page 1 of 25 and refuses more than 100 rows", () => {
    expect(getOwnLedgerSchema.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(getOwnLedgerSchema.safeParse({ pageSize: 101 }).success).toBe(false);
  });

  it("the own ledger takes no supplier: the supplier comes from the actor", () => {
    expect(getOwnLedgerSchema.safeParse({ supplierId }).success).toBe(false);
    expect(getSupplierLedgerSchema.safeParse({}).success).toBe(false);
    expect(getSupplierLedgerSchema.safeParse({ supplierId }).success).toBe(
      true,
    );
  });

  it("a payout and a commission payment take a positive whole amount up to the maximum", () => {
    for (const schema of [recordPayoutSchema, recordCommissionPaymentSchema]) {
      const ok = (amountCents: number) =>
        schema.safeParse({ supplierId, amountCents }).success;
      expect(ok(1)).toBe(true);
      expect(ok(MAX_LEDGER_AMOUNT_CENTS)).toBe(true);
      expect(ok(0)).toBe(false);
      expect(ok(-100)).toBe(false);
      expect(ok(1.5)).toBe(false);
      expect(ok(MAX_LEDGER_AMOUNT_CENTS + 1)).toBe(false);
    }
  });

  it("an adjustment takes either sign but never 0, and needs a reason", () => {
    const ok = (amountCents: number, description?: string) =>
      recordAdjustmentSchema.safeParse({ supplierId, amountCents, description })
        .success;
    expect(ok(-250, "Ispravka")).toBe(true);
    expect(ok(250, "Ispravka")).toBe(true);
    expect(ok(-MAX_LEDGER_AMOUNT_CENTS, "Ispravka")).toBe(true);
    expect(ok(0, "Ispravka")).toBe(false);
    expect(ok(-MAX_LEDGER_AMOUNT_CENTS - 1, "Ispravka")).toBe(false);
    expect(ok(250)).toBe(false);
    expect(ok(250, "   ")).toBe(false);
  });

  it("reference and note are trimmed; unknown keys are refused", () => {
    expect(
      recordPayoutSchema.parse({
        supplierId,
        amountCents: 100,
        reference: "  IZV-12  ",
      }).reference,
    ).toBe("IZV-12");
    expect(
      recordPayoutSchema.safeParse({
        supplierId,
        amountCents: 100,
        type: "sale",
      }).success,
    ).toBe(false);
  });

  it("the default rate is 0 to 10000 basis points, whole", () => {
    const ok = (rateBps: number) =>
      setDefaultCommissionRateSchema.safeParse({ rateBps }).success;
    expect(ok(0)).toBe(true);
    expect(ok(800)).toBe(true);
    expect(ok(10_000)).toBe(true);
    expect(ok(-1)).toBe(false);
    expect(ok(10_001)).toBe(false);
    expect(ok(8.5)).toBe(false);
  });
});
