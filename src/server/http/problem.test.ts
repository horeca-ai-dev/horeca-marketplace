import { describe, expect, it } from "vitest";
import {
  Conflict,
  Forbidden,
  NotFound,
  Unauthenticated,
  Validation,
} from "@/server/domain/errors";
import { problem, problemFromError } from "./problem";

const read = async (response: Response) => ({
  status: response.status,
  type: response.headers.get("content-type"),
  body: (await response.json()) as Record<string, unknown>,
});

describe("problem", () => {
  it("is application/problem+json, never cached", async () => {
    const response = problem(413, "PAYLOAD_TOO_LARGE", "Too big.");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await read(response)).toEqual({
      status: 413,
      type: "application/problem+json",
      body: {
        type: "about:blank",
        title: "Payload Too Large",
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        detail: "Too big.",
      },
    });
  });
});

describe("problemFromError", () => {
  it.each([
    [new Unauthenticated(), 401, "UNAUTHENTICATED"],
    [new NotFound(), 404, "NOT_FOUND"],
    [new Forbidden(), 403, "FORBIDDEN"],
    [new Conflict("Already taken."), 409, "CONFLICT"],
    [new Validation(), 422, "VALIDATION"],
  ])("keeps the status and code of %s", async (error, status, code) => {
    const { status: got, body } = await read(problemFromError(error));
    expect(got).toBe(status);
    expect(body).toMatchObject({ status, code, detail: error.message });
  });

  it("passes on the reason of a conflict and the field errors of a validation", async () => {
    const conflict = await read(
      problemFromError(new Conflict("Taken.", { reason: "SKU_TAKEN" })),
    );
    expect(conflict.body.reason).toBe("SKU_TAKEN");

    const invalid = await read(
      problemFromError(new Validation("Check.", { file: ["Choose a file."] })),
    );
    expect(invalid.body.fieldErrors).toEqual({ file: ["Choose a file."] });
  });

  it("answers anything unexpected as a plain 500 without its message", async () => {
    const { status, body } = await read(
      problemFromError(new Error("connection to 10.0.0.5 refused")),
    );
    expect(status).toBe(500);
    expect(body.code).toBe("INTERNAL");
    expect(JSON.stringify(body)).not.toContain("10.0.0.5");
  });
});
