import { describe, expect, it } from "vitest";
import { mapCartActionError } from "./errors";

const failed = (key: string) => ({ kind: "failed", key });

describe("mapCartActionError", () => {
  it("treats a failed request (no result) and an unknown error as the generic message", () => {
    expect(mapCartActionError(undefined)).toEqual(
      failed("cart.errors.generic"),
    );
    expect(mapCartActionError({})).toEqual(failed("cart.errors.generic"));
    expect(mapCartActionError({ serverError: { code: "INTERNAL" } })).toEqual(
      failed("cart.errors.generic"),
    );
  });

  it("reads a Zod rejection and the domain's VALIDATION as the quantity rule", () => {
    expect(
      mapCartActionError({ validationErrors: { fieldErrors: {} } }),
    ).toEqual(failed("cart.errors.quantity"));
    expect(mapCartActionError({ serverError: { code: "VALIDATION" } })).toEqual(
      failed("cart.errors.quantity"),
    );
  });

  it("sends an expired session to the login page", () => {
    expect(
      mapCartActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });

  it.each([
    ["NOT_FOUND", "cart.errors.notFound"],
    ["FORBIDDEN", "cart.errors.forbidden"],
    ["CONFLICT", "errors.conflict.message"],
  ])("maps %s to %s", (code, key) => {
    expect(mapCartActionError({ serverError: { code } })).toEqual(failed(key));
  });
});
