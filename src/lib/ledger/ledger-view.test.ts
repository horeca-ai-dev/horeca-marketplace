import { describe, expect, it } from "vitest";
import {
  LEDGER_PAGE_SIZE,
  balanceStatement,
  entryDirection,
  readLedgerQuery,
} from "./ledger-view";

// Sign (src/lib/schemas/ledger.ts): + = the platform owes the supplier more.
describe("balanceStatement", () => {
  it("a positive balance: the platform owes the supplier", () => {
    expect(balanceStatement(11_300)).toEqual({
      kind: "platformOwes",
      amountCents: 11_300,
    });
  });

  it("a negative balance: the supplier owes the platform, the amount without its sign", () => {
    expect(balanceStatement(-400)).toEqual({
      kind: "supplierOwes",
      amountCents: 400,
    });
  });

  it("zero: settled", () => {
    expect(balanceStatement(0)).toEqual({ kind: "settled", amountCents: 0 });
  });

  it("one cent either way is already a debt", () => {
    expect(balanceStatement(1).kind).toBe("platformOwes");
    expect(balanceStatement(-1).kind).toBe("supplierOwes");
  });
});

describe("entryDirection", () => {
  it("follows the sign of the amount, not the entry type", () => {
    expect(entryDirection(12_000)).toBe("credit"); // a sale
    expect(entryDirection(-700)).toBe("debit"); // a commission
    expect(entryDirection(-5_000)).toBe("debit"); // a payout
    expect(entryDirection(250)).toBe("credit"); // a positive adjustment
    expect(entryDirection(-250)).toBe("debit"); // a negative adjustment
  });

  it("a 0 commission (0 bps) goes under 'Na Vaš teret'", () => {
    expect(entryDirection(0)).toBe("debit");
  });
});

describe("readLedgerQuery", () => {
  it("page 1 without parameters", () => {
    expect(readLedgerQuery({})).toEqual({
      page: 1,
      pageSize: LEDGER_PAGE_SIZE,
    });
  });

  it("reads the page; the first of repeated values", () => {
    expect(readLedgerQuery({ page: "3" }).page).toBe(3);
    expect(readLedgerQuery({ page: ["2", "5"] }).page).toBe(2);
  });

  it("a bad page is page 1", () => {
    for (const page of ["0", "-2", "1.5", "abc", "", "1e400"])
      expect(readLedgerQuery({ page }).page).toBe(1);
  });

  it("ignores unknown parameters (the page size is not from the URL)", () => {
    expect(readLedgerQuery({ pageSize: "100", supplierId: "x" })).toEqual({
      page: 1,
      pageSize: LEDGER_PAGE_SIZE,
    });
  });
});
