import { describe, expect, it, vi } from "vitest";
import type { ActionResultLike, HandledFailure } from "./classify";
import { planFormFailure, runGuarded, type Lock } from "./submit";

type Data = { id: string };
type Result = ActionResultLike<Data> | undefined;

const handlers = () => ({
  success: vi.fn<(data: Data) => void | "leaving">(),
  unauthenticated: vi.fn<() => void>(),
  failure: vi.fn<(failure: HandledFailure) => void>(),
});
const serverError = (code: "UNAUTHENTICATED" | "FORBIDDEN"): Result => ({
  serverError: { ok: false, code, message: "x" },
});

describe("runGuarded", () => {
  it("skips a second call while the first is running: the action runs once", async () => {
    const lock: Lock = { current: false };
    let answer: (result: Result) => void = () => {};
    const call = vi.fn(
      () => new Promise<Result>((resolve) => (answer = resolve)),
    );
    const on = handlers();

    const first = runGuarded(lock, call, on);
    expect(lock.current).toBe(true);
    await expect(runGuarded(lock, call, on)).resolves.toBe("skipped");
    answer({ data: { id: "a" } });

    await expect(first).resolves.toBe("done");
    expect(call).toHaveBeenCalledTimes(1);
    expect(on.success).toHaveBeenCalledExactlyOnceWith({ id: "a" });
    expect(lock.current).toBe(false);
  });

  it("treats a rejected call as NETWORK", async () => {
    const lock: Lock = { current: false };
    const on = handlers();
    const result = await runGuarded<Data>(
      lock,
      () => Promise.reject(new Error("offline")),
      on,
    );
    expect(result).toBe("done");
    expect(on.failure).toHaveBeenCalledExactlyOnceWith({ code: "NETWORK" });
    expect(on.success).not.toHaveBeenCalled();
  });

  it("releases the lock after a failure, also when the handler is async", async () => {
    const lock: Lock = { current: false };
    const on = {
      ...handlers(),
      failure: vi.fn(async () => {
        await Promise.resolve();
        // Still held while the handler runs.
        expect(lock.current).toBe(true);
      }),
    };
    await runGuarded(lock, () => Promise.resolve(serverError("FORBIDDEN")), on);
    expect(on.failure).toHaveBeenCalledExactlyOnceWith({ code: "FORBIDDEN" });
    expect(lock.current).toBe(false);
  });

  it("releases the lock when a handler throws", async () => {
    const lock: Lock = { current: false };
    const on = handlers();
    on.success.mockImplementation(() => {
      throw new Error("handler");
    });
    await expect(
      runGuarded(lock, () => Promise.resolve({ data: { id: "a" } }), on),
    ).rejects.toThrow("handler");
    expect(lock.current).toBe(false);
  });

  it("keeps the lock when success answers that the page is leaving", async () => {
    const lock: Lock = { current: false };
    const on = handlers();
    on.success.mockReturnValue("leaving");
    await expect(
      runGuarded(lock, () => Promise.resolve({ data: { id: "a" } }), on),
    ).resolves.toBe("leaving");
    expect(lock.current).toBe(true);
  });

  it("keeps the lock on an expired session and calls only `unauthenticated`", async () => {
    const lock: Lock = { current: false };
    const on = handlers();
    await expect(
      runGuarded(
        lock,
        () => Promise.resolve(serverError("UNAUTHENTICATED")),
        on,
      ),
    ).resolves.toBe("leaving");
    expect(on.unauthenticated).toHaveBeenCalledTimes(1);
    expect(on.failure).not.toHaveBeenCalled();
    expect(lock.current).toBe(true);
  });
});

describe("planFormFailure", () => {
  type Path = "taxId" | "email";
  const options = {
    formMessage: (failure: HandledFailure) =>
      failure.code === "CONFLICT" ? null : (`form.${failure.code}` as const),
    fieldMap: { TAX_ID_TAKEN: { path: "taxId", type: "taken" } } as const,
    invalidFields: vi.fn((_failure: unknown, values: unknown) =>
      Object.keys(values as object).map((path) => ({ path: path as Path })),
    ),
  };

  it("marks the field of a conflict reason in the field map", () => {
    expect(
      planFormFailure<Path, string>(
        { code: "CONFLICT", reason: "TAX_ID_TAKEN" },
        {},
        options,
      ),
    ).toEqual({ formKey: null, marks: [{ path: "taxId", type: "taken" }] });
  });

  it("marks nothing for a reason outside the map, no reason, or another code", () => {
    for (const failure of [
      { code: "CONFLICT", reason: "EMAIL_TAKEN" },
      { code: "CONFLICT", reason: undefined },
      { code: "FORBIDDEN" },
    ] as const) {
      expect(planFormFailure<Path, string>(failure, {}, options).marks).toEqual(
        [],
      );
    }
    expect(
      planFormFailure<Path, string>({ code: "FORBIDDEN" }, {}, options).formKey,
    ).toBe("form.FORBIDDEN");
  });

  it("asks `invalidFields` on VALIDATION and gives its marks the type `server`", () => {
    const failure = {
      code: "VALIDATION",
      source: "schema",
      fieldErrors: {},
    } as const;
    const values = { email: "" };
    expect(planFormFailure<Path, string>(failure, values, options)).toEqual({
      formKey: "form.VALIDATION",
      marks: [{ path: "email", type: "server" }],
    });
    expect(options.invalidFields).toHaveBeenCalledWith(failure, values);
  });

  it("marks nothing on VALIDATION without `invalidFields`", () => {
    expect(
      planFormFailure(
        { code: "VALIDATION", source: "domain", fieldErrors: {} },
        {},
        { formMessage: () => "form.invalid" as const },
      ),
    ).toEqual({ formKey: "form.invalid", marks: [] });
  });
});
