import { describe, expect, it } from "vitest";
import { mapCheckoutActionError } from "./errors";
import { CHECKOUT_HREF, orderConfirmationHref, withDirectChoice } from "./href";

const failed = (key: string) => ({ kind: "failed", key });

describe("mapCheckoutActionError", () => {
  it("treats a failed request (no result) and an unknown error as the generic message", () => {
    expect(mapCheckoutActionError(undefined)).toEqual(
      failed("checkout.errors.generic"),
    );
    expect(mapCheckoutActionError({})).toEqual(
      failed("checkout.errors.generic"),
    );
    expect(
      mapCheckoutActionError({ serverError: { code: "INTERNAL" } }),
    ).toEqual(failed("checkout.errors.generic"));
  });

  it("reads a Zod rejection and the domain's VALIDATION as a stale page", () => {
    expect(mapCheckoutActionError({ validationErrors: {} })).toEqual(
      failed("checkout.errors.invalid"),
    );
    expect(
      mapCheckoutActionError({ serverError: { code: "VALIDATION" } }),
    ).toEqual(failed("checkout.errors.invalid"));
  });

  it("sends an expired session to the login page", () => {
    expect(
      mapCheckoutActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("names the delivery location for NOT_FOUND and the buyer rule for FORBIDDEN", () => {
    expect(
      mapCheckoutActionError({ serverError: { code: "NOT_FOUND" } }),
    ).toEqual(failed("checkout.errors.locationGone"));
    expect(
      mapCheckoutActionError({ serverError: { code: "FORBIDDEN" } }),
    ).toEqual(failed("checkout.errors.forbidden"));
  });

  it("shows the reason's own text for the checkout's conflicts, the shared one otherwise", () => {
    for (const reason of [
      "DELIVERY_LOCATION_ARCHIVED",
      "SAME_COMPANY",
      "AGREEMENT_STATE_INVALID",
    ]) {
      expect(
        mapCheckoutActionError({ serverError: { code: "CONFLICT", reason } }),
      ).toEqual(failed(`errors.conflict.reason.${reason}`));
    }
    expect(
      mapCheckoutActionError({
        serverError: { code: "CONFLICT", reason: "SKU_TAKEN" },
      }),
    ).toEqual(failed("errors.conflict.message"));
    expect(
      mapCheckoutActionError({ serverError: { code: "CONFLICT" } }),
    ).toEqual(failed("errors.conflict.message"));
  });
});

describe("checkout addresses", () => {
  it("carries the cart's mode choice, also an empty one (every group by card)", () => {
    expect(withDirectChoice(CHECKOUT_HREF, null)).toBe("/buyer/checkout");
    expect(withDirectChoice(CHECKOUT_HREF, "")).toBe("/buyer/checkout?direct=");
    expect(withDirectChoice(CHECKOUT_HREF, "org1,org2")).toBe(
      "/buyer/checkout?direct=org1%2Corg2",
    );
  });

  it("builds the confirmation page's address from the order id", () => {
    expect(orderConfirmationHref("abc")).toBe("/buyer/orders/abc/confirmation");
  });
});
