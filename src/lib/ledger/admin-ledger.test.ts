import { describe, expect, it } from "vitest";
import {
  ADMIN_COMMISSION_PATH,
  owedColumns,
  supplierLedgerHref,
} from "./admin-ledger";

describe("supplierLedgerHref", () => {
  it("is the supplier's page under the overview", () => {
    expect(supplierLedgerHref("org1")).toBe(`${ADMIN_COMMISSION_PATH}/org1`);
  });

  it("escapes an id, so it stays one path segment", () => {
    expect(supplierLedgerHref("a/b?c")).toBe(
      `${ADMIN_COMMISSION_PATH}/a%2Fb%3Fc`,
    );
  });
});

// Sign (src/lib/schemas/ledger.ts): + = the platform owes the supplier more.
describe("owedColumns", () => {
  it("a positive balance goes under 'Platforma duguje'", () => {
    expect(owedColumns(11_300)).toEqual({
      platformOwesCents: 11_300,
      supplierOwesCents: null,
    });
  });

  it("a negative balance goes under 'Dobavljač duguje', without its sign", () => {
    expect(owedColumns(-400)).toEqual({
      platformOwesCents: null,
      supplierOwesCents: 400,
    });
  });

  it("a settled supplier is in neither column", () => {
    expect(owedColumns(0)).toEqual({
      platformOwesCents: null,
      supplierOwesCents: null,
    });
  });
});
