import { describe, expect, it } from "vitest";
import { MAX_LEDGER_AMOUNT_CENTS } from "@/lib/schemas/ledger";
import {
  amountErrorKey,
  mapLedgerActionError,
  optionalText,
  parseLedgerAmount,
  parsePercentToBps,
  percentText,
  signedAdjustmentCents,
} from "./ledger-form";

describe("parseLedgerAmount", () => {
  it.each([
    ["50", 5_000],
    ["50,5", 5_050],
    ["50,05", 5_005],
    ["0,01", 1],
    ["1.234,56", 123_456],
    ["1234,56 €", 123_456],
    ["1.000.000,00", MAX_LEDGER_AMOUNT_CENTS],
  ])("%s → %i cents", (text, cents) => {
    expect(parseLedgerAmount(text)).toEqual({ ok: true, cents });
  });

  it("the result is always an integer (no float arithmetic on the text)", () => {
    // 0.1 + 0.2 and 1.15 * 100 are the classic float traps.
    expect(parseLedgerAmount("0,30")).toEqual({ ok: true, cents: 30 });
    expect(parseLedgerAmount("1,15")).toEqual({ ok: true, cents: 115 });
    expect(parseLedgerAmount("4,35")).toEqual({ ok: true, cents: 435 });
  });

  it.each([
    ["", "required"],
    ["   ", "required"],
    ["50.5", "invalid"], // a dot is never a decimal point
    ["50,555", "invalid"], // nothing is rounded or cut
    ["-50", "invalid"], // the direction is chosen in words, never typed
    ["+50", "invalid"],
    ["abc", "invalid"],
    ["0", "zero"],
    ["0,00", "zero"],
    ["1.000.000,01", "tooLarge"],
  ])("%j is refused: %s", (text, error) => {
    expect(parseLedgerAmount(text)).toEqual({ ok: false, error });
  });
});

describe("parseLedgerAmount with the payout's limit (#200)", () => {
  const AVAILABLE = 6_300;

  it("below the limit and exactly the limit are allowed", () => {
    expect(parseLedgerAmount("62,99", AVAILABLE)).toEqual({
      ok: true,
      cents: 6_299,
    });
    expect(parseLedgerAmount("63,00", AVAILABLE)).toEqual({
      ok: true,
      cents: 6_300,
    });
  });

  it("one cent above the limit is refused", () => {
    expect(parseLedgerAmount("63,01", AVAILABLE)).toEqual({
      ok: false,
      error: "aboveAvailable",
    });
  });

  it("the limit is named before the general maximum", () => {
    expect(parseLedgerAmount("2.000.000,00", AVAILABLE)).toEqual({
      ok: false,
      error: "aboveAvailable",
    });
  });

  it("the other rules come first: empty, not an amount, zero", () => {
    expect(parseLedgerAmount("", AVAILABLE)).toEqual({
      ok: false,
      error: "required",
    });
    expect(parseLedgerAmount("63.00", AVAILABLE)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(parseLedgerAmount("0", AVAILABLE)).toEqual({
      ok: false,
      error: "zero",
    });
  });

  it("without a limit nothing changes (commission payment, adjustment)", () => {
    expect(parseLedgerAmount("63,01")).toEqual({ ok: true, cents: 6_301 });
  });
});

// Sign (src/lib/schemas/ledger.ts): + = the platform owes the supplier more.
describe("signedAdjustmentCents", () => {
  it("in the supplier's favour is positive", () => {
    expect(signedAdjustmentCents("credit", 2_500)).toBe(2_500);
  });

  it("against the supplier is negative", () => {
    expect(signedAdjustmentCents("debit", 2_500)).toBe(-2_500);
  });
});

describe("parsePercentToBps", () => {
  it.each([
    ["8", 800],
    ["8,5", 850],
    ["8,25", 825],
    ["8 %", 800],
    ["8,5%", 850],
    ["0", 0],
    ["0,05", 5],
    ["100", 10_000],
  ])("%s → %i bps", (text, rateBps) => {
    expect(parsePercentToBps(text)).toEqual({ ok: true, rateBps });
  });

  it.each([
    ["", "required"],
    ["8.5", "invalid"],
    ["8,255", "invalid"], // a third decimal would be a fraction of a basis point
    ["-8", "invalid"],
    ["8 €", "invalid"],
    ["osam", "invalid"],
    ["100,01", "tooLarge"],
    ["800", "tooLarge"], // basis points typed where percent is asked
  ])("%j is refused: %s", (text, error) => {
    expect(parsePercentToBps(text)).toEqual({ ok: false, error });
  });
});

describe("percentText", () => {
  it.each([
    [800, "8"],
    [850, "8,5"],
    [825, "8,25"],
    [650, "6,5"],
    [0, "0"],
    [5, "0,05"],
    [10_000, "100"],
  ])("%i bps → %s", (rateBps, text) => {
    expect(percentText(rateBps)).toBe(text);
  });

  it("what it writes is read back as the same rate", () => {
    for (const rateBps of [0, 1, 5, 50, 99, 100, 650, 800, 825, 10_000]) {
      expect(parsePercentToBps(percentText(rateBps))).toEqual({
        ok: true,
        rateBps,
      });
    }
  });
});

describe("optionalText", () => {
  it("trims, and leaves an empty field out", () => {
    expect(optionalText("  IZV-12 ")).toBe("IZV-12");
    expect(optionalText("")).toBeUndefined();
    expect(optionalText("   ")).toBeUndefined();
  });
});

describe("mapLedgerActionError", () => {
  it("a payout above the balance: its own text at the amount field, and the page is read again", () => {
    expect(
      mapLedgerActionError({
        serverError: { code: "CONFLICT", reason: "PAYOUT_EXCEEDS_BALANCE" },
      }),
    ).toEqual({
      kind: "failed",
      key: "errors.conflict.reason.PAYOUT_EXCEEDS_BALANCE",
      stale: true,
      field: "amount",
    });
  });

  it("a commission payment above the debt: its own text at the amount field, and the page is read again", () => {
    expect(
      mapLedgerActionError({
        serverError: {
          code: "CONFLICT",
          reason: "COMMISSION_PAYMENT_EXCEEDS_DEBT",
        },
      }),
    ).toEqual({
      kind: "failed",
      key: "errors.conflict.reason.COMMISSION_PAYMENT_EXCEEDS_DEBT",
      stale: true,
      field: "amount",
    });
  });

  it("another conflict: the shared text, and the page is read again", () => {
    expect(mapLedgerActionError({ serverError: { code: "CONFLICT" } })).toEqual(
      { kind: "failed", key: "errors.conflict.message", stale: true },
    );
  });

  it("a supplier that is gone: stale", () => {
    expect(
      mapLedgerActionError({ serverError: { code: "NOT_FOUND" } }),
    ).toEqual({
      kind: "failed",
      key: "adminLedger.errors.notFound",
      stale: true,
    });
  });

  it.each([
    [{ validationErrors: { fieldErrors: {} } }, "adminLedger.errors.invalid"],
    [{ serverError: { code: "VALIDATION" } }, "adminLedger.errors.invalid"],
    [{ serverError: { code: "FORBIDDEN" } }, "errors.forbidden.message"],
    [{ serverError: { code: "INTERNAL" } }, "adminLedger.errors.generic"],
    [undefined, "adminLedger.errors.generic"],
    [{}, "adminLedger.errors.generic"],
  ])("%j → %s, nothing to read again", (result, key) => {
    expect(mapLedgerActionError(result)).toEqual({
      kind: "failed",
      key,
      stale: false,
    });
  });

  it("no session: the caller goes to the login page", () => {
    expect(
      mapLedgerActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });
});

describe("amountErrorKey", () => {
  it("over the limit, a commission payment names the debt and a payout what is available", () => {
    expect(amountErrorKey("commissionPayment", "aboveAvailable")).toBe(
      "aboveOwed",
    );
    expect(amountErrorKey("payout", "aboveAvailable")).toBe("aboveAvailable");
  });

  it("every other rule reads the same in both dialogs", () => {
    for (const error of ["required", "invalid", "zero", "tooLarge"] as const) {
      expect(amountErrorKey("commissionPayment", error)).toBe(error);
      expect(amountErrorKey("payout", error)).toBe(error);
    }
  });
});
