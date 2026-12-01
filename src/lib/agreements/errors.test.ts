import { describe, expect, it } from "vitest";
import { mapAgreementActionError } from "./errors";

const failed = (key: string, stale = false) => ({ kind: "failed", key, stale });

describe("mapAgreementActionError", () => {
  it("treats a failed request (no result) and an unknown error as the generic message", () => {
    expect(mapAgreementActionError(undefined)).toEqual(
      failed("agreements.errors.generic"),
    );
    expect(mapAgreementActionError({})).toEqual(
      failed("agreements.errors.generic"),
    );
    expect(
      mapAgreementActionError({ serverError: { code: "INTERNAL" } }),
    ).toEqual(failed("agreements.errors.generic"));
  });

  it("reads a Zod rejection and the domain's VALIDATION as invalid input", () => {
    expect(mapAgreementActionError({ validationErrors: {} })).toEqual(
      failed("agreements.errors.invalid"),
    );
    expect(
      mapAgreementActionError({ serverError: { code: "VALIDATION" } }),
    ).toEqual(failed("agreements.errors.invalid"));
  });

  it("sends an expired session to the login page", () => {
    expect(
      mapAgreementActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("says the wrong side may not act, and does not call the page stale", () => {
    expect(
      mapAgreementActionError({ serverError: { code: "FORBIDDEN" } }),
    ).toEqual(failed("agreements.errors.forbidden"));
  });

  it("marks NOT_FOUND as stale: the supplier or the request is no longer there", () => {
    expect(
      mapAgreementActionError({ serverError: { code: "NOT_FOUND" } }),
    ).toEqual(failed("agreements.errors.notFound", true));
  });

  it("uses the reason's own text for a second request and for a request already decided", () => {
    expect(
      mapAgreementActionError({
        serverError: { code: "CONFLICT", reason: "AGREEMENT_ALREADY_OPEN" },
      }),
    ).toEqual(failed("errors.conflict.reason.AGREEMENT_ALREADY_OPEN", true));
    expect(
      mapAgreementActionError({
        serverError: { code: "CONFLICT", reason: "AGREEMENT_STATE_INVALID" },
      }),
    ).toEqual(failed("errors.conflict.reason.AGREEMENT_STATE_INVALID", true));
  });

  it("falls back to the shared conflict message for no reason or another one", () => {
    expect(
      mapAgreementActionError({ serverError: { code: "CONFLICT" } }),
    ).toEqual(failed("errors.conflict.message", true));
    expect(
      mapAgreementActionError({
        serverError: { code: "CONFLICT", reason: "SKU_TAKEN" },
      }),
    ).toEqual(failed("errors.conflict.message", true));
  });
});
