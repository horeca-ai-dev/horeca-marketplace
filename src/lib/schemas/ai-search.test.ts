import { describe, expect, it } from "vitest";
import {
  AI_SEARCH_QUERY_MAX,
  AI_SEARCH_QUERY_MIN,
  getSearchInterpretationSchema,
  interpretSearchSchema,
} from "./ai-search";
import { searchProductsSchema } from "./search";

describe("interpretSearchSchema", () => {
  it("accepts a query, trimmed", () => {
    expect(
      interpretSearchSchema.parse({ query: "  kolica do 200 €  " }).query,
    ).toBe("kolica do 200 €");
  });

  it("measures the length after trimming: 3 to 100 characters", () => {
    const ok = (query: string) =>
      interpretSearchSchema.safeParse({ query }).success;
    expect(ok("a".repeat(AI_SEARCH_QUERY_MIN))).toBe(true);
    expect(ok(` ${"a".repeat(AI_SEARCH_QUERY_MIN - 1)} `)).toBe(false);
    expect(ok("a".repeat(AI_SEARCH_QUERY_MAX))).toBe(true);
    expect(ok("a".repeat(AI_SEARCH_QUERY_MAX + 1))).toBe(false);
  });

  it("every accepted query is also a valid plain search (the fallback)", () => {
    const query = "a".repeat(AI_SEARCH_QUERY_MAX);
    expect(searchProductsSchema.safeParse({ q: query }).success).toBe(true);
  });

  it("rejects unknown keys — the organization never comes from the input", () => {
    expect(
      interpretSearchSchema.safeParse({ query: "kolica", orgId: "someone" })
        .success,
    ).toBe(false);
  });
});

describe("getSearchInterpretationSchema", () => {
  it("takes only a uuid request id", () => {
    expect(
      getSearchInterpretationSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
      }).success,
    ).toBe(true);
    expect(
      getSearchInterpretationSchema.safeParse({ requestId: "1" }).success,
    ).toBe(false);
  });
});
