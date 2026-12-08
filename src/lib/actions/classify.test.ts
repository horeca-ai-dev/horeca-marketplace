import type { InferSafeActionFnResult } from "next-safe-action";
import { describe, expect, it } from "vitest";
// Type only: erased at run time, so the action's server code is never loaded.
import type { addCartItemAction } from "@/server/actions/cart";
import type { ActionError } from "./action-error";
import { classifyActionResult, type ActionResultLike } from "./classify";

const serverError = (
  code: ActionError["code"],
  extra: Partial<ActionError> = {},
): ActionResultLike<never> => ({
  serverError: { ok: false, code, message: "English text.", ...extra },
});

const failure = (result: ActionResultLike<unknown> | undefined) => {
  const outcome = classifyActionResult(result);
  if (outcome.ok) throw new Error("expected a failure");
  return outcome.failure;
};

describe("classifyActionResult", () => {
  it("1. no result at all is NETWORK", () => {
    expect(failure(undefined)).toEqual({ code: "NETWORK" });
  });

  it("2. data is success; data: null is not", () => {
    expect(classifyActionResult({ data: { id: "a" } })).toEqual({
      ok: true,
      data: { id: "a" },
    });
    expect(classifyActionResult({ data: 0 })).toEqual({ ok: true, data: 0 });
    expect(failure({ data: null })).toEqual({ code: "NETWORK" });
  });

  it("3. a Zod rejection is VALIDATION from the schema, with its fields (undefined ones dropped)", () => {
    expect(
      failure({
        validationErrors: {
          formErrors: [],
          fieldErrors: { quantity: ["Too small."], note: undefined },
        },
      }),
    ).toEqual({
      code: "VALIDATION",
      source: "schema",
      fieldErrors: { quantity: ["Too small."] },
    });
    expect(failure({ validationErrors: {} })).toEqual({
      code: "VALIDATION",
      source: "schema",
      fieldErrors: {},
    });
  });

  it("4. neither data nor an error is NETWORK", () => {
    expect(failure({})).toEqual({ code: "NETWORK" });
  });

  it("5. a code this tab does not know is INTERNAL", () => {
    const fromNewerServer = {
      serverError: { ok: false, code: "TEAPOT", message: "?" },
    } as unknown as ActionResultLike<never>;
    expect(failure(fromNewerServer)).toEqual({ code: "INTERNAL" });
  });

  it.each(["UNAUTHENTICATED", "NOT_FOUND", "FORBIDDEN", "INTERNAL"] as const)(
    "6. %s passes through as it is",
    (code) => {
      expect(failure(serverError(code))).toEqual({ code });
    },
  );

  it("6. the domain's VALIDATION carries its field errors (none → {})", () => {
    expect(
      failure(
        serverError("VALIDATION", { fieldErrors: { parentId: ["Too deep."] } }),
      ),
    ).toEqual({
      code: "VALIDATION",
      source: "domain",
      fieldErrors: { parentId: ["Too deep."] },
    });
    expect(failure(serverError("VALIDATION"))).toEqual({
      code: "VALIDATION",
      source: "domain",
      fieldErrors: {},
    });
  });

  it("6. CONFLICT passes its reason on, or undefined without one", () => {
    expect(failure(serverError("CONFLICT", { reason: "SKU_TAKEN" }))).toEqual({
      code: "CONFLICT",
      reason: "SKU_TAKEN",
    });
    expect(failure(serverError("CONFLICT"))).toEqual({
      code: "CONFLICT",
      reason: undefined,
    });
  });

  it("accepts the result type of a real action (next-safe-action's own type)", () => {
    // Compiles only while next-safe-action's result fits ActionResultLike; tsc checks it, the body never runs.
    const classify = (
      result: InferSafeActionFnResult<typeof addCartItemAction> | undefined,
    ) => classifyActionResult(result);
    expect(typeof classify).toBe("function");
  });
});
