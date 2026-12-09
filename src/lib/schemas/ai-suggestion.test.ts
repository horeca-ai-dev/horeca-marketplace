import { describe, expect, it } from "vitest";
import {
  AI_DESCRIPTION_MAX,
  AI_DESCRIPTION_MIN,
  getAttributeSuggestionSchema,
  requestAttributeSuggestionSchema,
} from "./ai-suggestion";

const CATEGORY = "11111111-1111-4111-8111-111111111111";

describe("requestAttributeSuggestionSchema", () => {
  it("accepts a category and a description, trimmed", () => {
    const parsed = requestAttributeSuggestionSchema.parse({
      categoryId: CATEGORY,
      description: "  Tacna od nerđajućeg čelika, 40 x 30 cm.  ",
    });
    expect(parsed.description).toBe("Tacna od nerđajućeg čelika, 40 x 30 cm.");
  });

  it("measures the length after trimming: 20 to 5000 characters", () => {
    const ok = (description: string) =>
      requestAttributeSuggestionSchema.safeParse({
        categoryId: CATEGORY,
        description,
      }).success;
    expect(ok("a".repeat(AI_DESCRIPTION_MIN))).toBe(true);
    expect(ok(` ${"a".repeat(AI_DESCRIPTION_MIN - 1)} `)).toBe(false);
    expect(ok("a".repeat(AI_DESCRIPTION_MAX))).toBe(true);
    expect(ok("a".repeat(AI_DESCRIPTION_MAX + 1))).toBe(false);
  });

  it("rejects unknown keys — the organization never comes from the input", () => {
    expect(
      requestAttributeSuggestionSchema.safeParse({
        categoryId: CATEGORY,
        description: "a".repeat(30),
        supplierOrgId: "someone-else",
      }).success,
    ).toBe(false);
  });

  it("rejects a category that is not a uuid", () => {
    expect(
      requestAttributeSuggestionSchema.safeParse({
        categoryId: "frizideri",
        description: "a".repeat(30),
      }).success,
    ).toBe(false);
  });
});

describe("getAttributeSuggestionSchema", () => {
  it("takes only a uuid request id", () => {
    expect(
      getAttributeSuggestionSchema.safeParse({ requestId: CATEGORY }).success,
    ).toBe(true);
    expect(
      getAttributeSuggestionSchema.safeParse({ requestId: "1" }).success,
    ).toBe(false);
    expect(
      getAttributeSuggestionSchema.safeParse({ requestId: CATEGORY, extra: 1 })
        .success,
    ).toBe(false);
  });
});
