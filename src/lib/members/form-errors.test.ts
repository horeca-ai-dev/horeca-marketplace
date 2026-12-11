import { describe, expect, it } from "vitest";
import { TAKEN } from "@/lib/auth/form-errors";
import { memberFailure, memberFieldErrorKey } from "./form-errors";

describe("memberFieldErrorKey", () => {
  it("tells an empty field from an invalid one", () => {
    expect(memberFieldErrorKey("name", "")).toBe("auth.errors.name.required");
    expect(memberFieldErrorKey("name", "A")).toBe("auth.errors.name.invalid");
    expect(memberFieldErrorKey("email", "  ")).toBe(
      "auth.errors.email.required",
    );
    expect(memberFieldErrorKey("email", "ana@")).toBe(
      "auth.errors.email.invalid",
    );
  });

  it("has its own text for an e-mail that already has an account", () => {
    expect(memberFieldErrorKey("email", "ana@firma.me", TAKEN)).toBe(
      "members.errors.emailTaken",
    );
    // "taken" exists for the e-mail only.
    expect(memberFieldErrorKey("name", "Ana Anić", TAKEN)).toBe(
      "auth.errors.name.invalid",
    );
  });
});

describe("memberFailure", () => {
  it("leaves EMAIL_TAKEN to the e-mail field", () => {
    expect(memberFailure({ code: "CONFLICT", reason: "EMAIL_TAKEN" })).toEqual({
      key: null,
      stale: false,
    });
  });

  it("marks the list as out of date when the invitation is gone or accepted", () => {
    expect(memberFailure({ code: "NOT_FOUND" })).toEqual({
      key: "members.errors.notFound",
      stale: true,
    });
    expect(
      memberFailure({ code: "CONFLICT", reason: "MEMBER_ALREADY_ACTIVE" }),
    ).toEqual({
      key: "errors.conflict.reason.MEMBER_ALREADY_ACTIVE",
      stale: true,
    });
  });

  it("says that only the owner may do this on a 403", () => {
    expect(memberFailure({ code: "FORBIDDEN" })).toEqual({
      key: "members.errors.ownerOnly",
      stale: false,
    });
  });

  it("maps the rest to a message in the dialog", () => {
    expect(
      memberFailure({ code: "VALIDATION", source: "schema", fieldErrors: {} })
        .key,
    ).toBe("members.errors.validation");
    expect(memberFailure({ code: "CONFLICT", reason: undefined }).key).toBe(
      "errors.conflict.message",
    );
    expect(memberFailure({ code: "CONFLICT", reason: "SKU_TAKEN" }).key).toBe(
      "errors.conflict.message",
    );
    expect(memberFailure({ code: "NETWORK" }).key).toBe(
      "members.errors.generic",
    );
    expect(memberFailure({ code: "INTERNAL" }).key).toBe(
      "members.errors.generic",
    );
  });
});
