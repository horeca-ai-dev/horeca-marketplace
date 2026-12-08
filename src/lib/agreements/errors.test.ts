import { describe, expect, it } from "vitest";
import {
  classifyActionResult,
  type ActionResultLike,
} from "@/lib/actions/classify";
import { agreementFailure } from "./errors";

const failed = (key: string, stale = false) => ({ kind: "failed", key, stale });

/** A raw action result, classified as the submit hook does it, then mapped. An expired session never reaches the map. */
function agreementFailureOf(result: unknown) {
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  if (outcome.ok) throw new Error("not a failure");
  if (outcome.failure.code === "UNAUTHENTICATED") return "unauthenticated";
  return agreementFailure(outcome.failure);
}

describe("agreementFailure", () => {
  it("treats a failed request (no result) and an unknown error as the generic message", () => {
    expect(agreementFailureOf(undefined)).toEqual(
      failed("agreements.errors.generic"),
    );
    expect(agreementFailureOf({})).toEqual(failed("agreements.errors.generic"));
    expect(agreementFailureOf({ serverError: { code: "INTERNAL" } })).toEqual(
      failed("agreements.errors.generic"),
    );
  });

  it("reads a Zod rejection and the domain's VALIDATION as invalid input", () => {
    expect(agreementFailureOf({ validationErrors: {} })).toEqual(
      failed("agreements.errors.invalid"),
    );
    expect(agreementFailureOf({ serverError: { code: "VALIDATION" } })).toEqual(
      failed("agreements.errors.invalid"),
    );
  });

  it("leaves an expired session to the caller", () => {
    expect(
      agreementFailureOf({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toBe("unauthenticated");
  });

  it("says the wrong side may not act, and does not call the page stale", () => {
    expect(agreementFailureOf({ serverError: { code: "FORBIDDEN" } })).toEqual(
      failed("agreements.errors.forbidden"),
    );
  });

  it("marks NOT_FOUND as stale: the supplier or the request is no longer there", () => {
    expect(agreementFailureOf({ serverError: { code: "NOT_FOUND" } })).toEqual(
      failed("agreements.errors.notFound", true),
    );
  });

  it("uses the reason's own text for a second request and for a request already decided", () => {
    expect(
      agreementFailureOf({
        serverError: { code: "CONFLICT", reason: "AGREEMENT_ALREADY_OPEN" },
      }),
    ).toEqual(failed("errors.conflict.reason.AGREEMENT_ALREADY_OPEN", true));
    expect(
      agreementFailureOf({
        serverError: { code: "CONFLICT", reason: "AGREEMENT_STATE_INVALID" },
      }),
    ).toEqual(failed("errors.conflict.reason.AGREEMENT_STATE_INVALID", true));
  });

  it("falls back to the shared conflict message for no reason or another one", () => {
    expect(agreementFailureOf({ serverError: { code: "CONFLICT" } })).toEqual(
      failed("errors.conflict.message", true),
    );
    expect(
      agreementFailureOf({
        serverError: { code: "CONFLICT", reason: "SKU_TAKEN" },
      }),
    ).toEqual(failed("errors.conflict.message", true));
  });
});
