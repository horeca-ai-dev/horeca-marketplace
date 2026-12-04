import { describe, expect, it } from "vitest";
import {
  ADMIN_COMMISSION_PATH,
  owedColumns,
  payoutOffer,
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

// The two numbers as the domain gives them (#200): available = max(0, balance − awaiting card payment).
describe("payoutOffer", () => {
  it("balance 0: no payout to offer", () => {
    expect(
      payoutOffer({ balanceCents: 0, availableForPayoutCents: 0 }),
    ).toEqual({ state: "hidden" });
  });

  it("the supplier owes the platform: no payout to offer", () => {
    expect(
      payoutOffer({ balanceCents: -400, availableForPayoutCents: 0 }),
    ).toEqual({ state: "hidden" });
  });

  it("everything awaits card payment: shown, but blocked", () => {
    // balance 11 300, awaiting 11 300
    expect(
      payoutOffer({ balanceCents: 11_300, availableForPayoutCents: 0 }),
    ).toEqual({ state: "blocked" });
  });

  it("more awaits card payment than the balance holds (after an earlier payout): blocked", () => {
    // balance 2 000, awaiting 11 300 → the domain answers 0, never a negative amount
    expect(
      payoutOffer({ balanceCents: 2_000, availableForPayoutCents: 0 }),
    ).toEqual({ state: "blocked" });
  });

  it("part awaits card payment: a payout up to the rest", () => {
    // balance 11 300, awaiting 5 000
    expect(
      payoutOffer({ balanceCents: 11_300, availableForPayoutCents: 6_300 }),
    ).toEqual({ state: "available", maxCents: 6_300 });
  });

  it("nothing awaits card payment: a payout up to the whole balance", () => {
    expect(
      payoutOffer({ balanceCents: 11_300, availableForPayoutCents: 11_300 }),
    ).toEqual({ state: "available", maxCents: 11_300 });
  });
});
