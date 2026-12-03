import { describe, expect, it } from "vitest";
import { canPayOrder, mapPayOrderActionError } from "./pay";

const failed = (key: string, stale = false) => ({ kind: "failed", key, stale });

describe("canPayOrder", () => {
  it("is true only for an unpaid order", () => {
    expect(canPayOrder({ paymentStatus: "unpaid" })).toBe(true);
    for (const paymentStatus of [
      "paid",
      "refund_due",
      "not_applicable",
    ] as const) {
      expect(canPayOrder({ paymentStatus })).toBe(false);
    }
  });
});

describe("mapPayOrderActionError", () => {
  it("treats a failed request (no result) and an unknown error as the generic message", () => {
    expect(mapPayOrderActionError(undefined)).toEqual(
      failed("buyerOrders.pay.generic"),
    );
    expect(mapPayOrderActionError({})).toEqual(
      failed("buyerOrders.pay.generic"),
    );
    expect(
      mapPayOrderActionError({ serverError: { code: "INTERNAL" } }),
    ).toEqual(failed("buyerOrders.pay.generic"));
  });

  it("reads a Zod rejection and NOT_FOUND as an order that is gone (stale)", () => {
    expect(mapPayOrderActionError({ validationErrors: {} })).toEqual(
      failed("buyerOrders.pay.notFound", true),
    );
    expect(
      mapPayOrderActionError({ serverError: { code: "NOT_FOUND" } }),
    ).toEqual(failed("buyerOrders.pay.notFound", true));
  });

  it("uses NOTHING_TO_PAY's own text and reads the page again", () => {
    expect(
      mapPayOrderActionError({
        serverError: { code: "CONFLICT", reason: "NOTHING_TO_PAY" },
      }),
    ).toEqual(failed("errors.conflict.reason.NOTHING_TO_PAY", true));
  });

  it("falls back to the shared conflict message for no reason or another one", () => {
    expect(
      mapPayOrderActionError({ serverError: { code: "CONFLICT" } }),
    ).toEqual(failed("errors.conflict.message", true));
    expect(
      mapPayOrderActionError({
        serverError: { code: "CONFLICT", reason: "SKU_TAKEN" },
      }),
    ).toEqual(failed("errors.conflict.message", true));
  });

  it("says the role may not act, and does not call the page stale", () => {
    expect(
      mapPayOrderActionError({ serverError: { code: "FORBIDDEN" } }),
    ).toEqual(failed("errors.forbidden.message"));
  });

  it("sends an expired session to the login page", () => {
    expect(
      mapPayOrderActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });
});
