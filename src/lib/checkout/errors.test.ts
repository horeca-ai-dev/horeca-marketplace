import { describe, expect, it } from "vitest";
import {
  classifyActionResult,
  type ActionResultLike,
} from "@/lib/actions/classify";
import { checkoutFailure } from "./errors";
import { CHECKOUT_HREF, orderConfirmationHref, withDirectChoice } from "./href";

const failed = (key: string) => ({ kind: "failed", key });

/** A raw action result, classified as the submit hook does it, then mapped. An expired session never reaches the map. */
function checkoutFailureOf(result: unknown) {
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  if (outcome.ok) throw new Error("not a failure");
  if (outcome.failure.code === "UNAUTHENTICATED") return "unauthenticated";
  return checkoutFailure(outcome.failure);
}

describe("checkoutFailure", () => {
  it("treats a failed request (no result) and an unknown error as the generic message", () => {
    expect(checkoutFailureOf(undefined)).toEqual(
      failed("checkout.errors.generic"),
    );
    expect(checkoutFailureOf({})).toEqual(failed("checkout.errors.generic"));
    expect(checkoutFailureOf({ serverError: { code: "INTERNAL" } })).toEqual(
      failed("checkout.errors.generic"),
    );
  });

  it("reads a Zod rejection and the domain's VALIDATION as a stale page", () => {
    expect(checkoutFailureOf({ validationErrors: {} })).toEqual(
      failed("checkout.errors.invalid"),
    );
    expect(checkoutFailureOf({ serverError: { code: "VALIDATION" } })).toEqual(
      failed("checkout.errors.invalid"),
    );
  });

  it("leaves an expired session to the caller", () => {
    expect(
      checkoutFailureOf({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toBe("unauthenticated");
  });

  it("names the delivery location for NOT_FOUND and the buyer rule for FORBIDDEN", () => {
    expect(checkoutFailureOf({ serverError: { code: "NOT_FOUND" } })).toEqual(
      failed("checkout.errors.locationGone"),
    );
    expect(checkoutFailureOf({ serverError: { code: "FORBIDDEN" } })).toEqual(
      failed("checkout.errors.forbidden"),
    );
  });

  it("shows the reason's own text for the checkout's conflicts, the shared one otherwise", () => {
    for (const reason of [
      "DELIVERY_LOCATION_ARCHIVED",
      "SAME_COMPANY",
      "AGREEMENT_STATE_INVALID",
    ]) {
      expect(
        checkoutFailureOf({ serverError: { code: "CONFLICT", reason } }),
      ).toEqual(failed(`errors.conflict.reason.${reason}`));
    }
    expect(
      checkoutFailureOf({
        serverError: { code: "CONFLICT", reason: "SKU_TAKEN" },
      }),
    ).toEqual(failed("errors.conflict.message"));
    expect(checkoutFailureOf({ serverError: { code: "CONFLICT" } })).toEqual(
      failed("errors.conflict.message"),
    );
  });
});

describe("checkout addresses", () => {
  it("carries the cart's mode choice, also an empty one (every group by card)", () => {
    expect(withDirectChoice(CHECKOUT_HREF, null)).toBe(
      "/kupac/nova-porudzbina",
    );
    expect(withDirectChoice(CHECKOUT_HREF, "")).toBe(
      "/kupac/nova-porudzbina?direct=",
    );
    expect(withDirectChoice(CHECKOUT_HREF, "org1,org2")).toBe(
      "/kupac/nova-porudzbina?direct=org1%2Corg2",
    );
  });

  it("builds the confirmation page's address from the order id", () => {
    expect(orderConfirmationHref("abc")).toBe("/kupac/porudzbine/abc/potvrda");
  });
});
