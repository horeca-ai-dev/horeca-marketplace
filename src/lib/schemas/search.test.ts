import { describe, expect, it } from "vitest";
import {
  SEARCH_DEFAULT_PAGE_SIZE,
  SEARCH_MAX_HITS,
  SEARCH_MAX_PAGE_SIZE,
  searchProductsSchema,
} from "./search";

const CATEGORY = "22222222-2222-4222-8222-222222222222";

describe("searchProductsSchema", () => {
  it("accepts no filters at all and fills the defaults", () => {
    expect(searchProductsSchema.parse({})).toEqual({
      sort: "relevance",
      page: 1,
      pageSize: SEARCH_DEFAULT_PAGE_SIZE,
    });
  });

  it("trims the query, and an empty or blank query means no query", () => {
    expect(searchProductsSchema.parse({ q: "  hlađenje " }).q).toBe("hlađenje");
    expect(searchProductsSchema.parse({ q: "" }).q).toBeUndefined();
    expect(searchProductsSchema.parse({ q: "   " }).q).toBeUndefined();
  });

  it("rejects a query over 100 characters", () => {
    expect(searchProductsSchema.safeParse({ q: "a".repeat(101) }).success).toBe(
      false,
    );
  });

  it("rejects keys it does not know (a request cannot add its own filter)", () => {
    expect(searchProductsSchema.safeParse({ supplierOrgId: "x" }).success).toBe(
      false,
    );
    expect(searchProductsSchema.safeParse({ filter: "a = 1" }).success).toBe(
      false,
    );
  });

  it("accepts a full filter set", () => {
    const parsed = searchProductsSchema.parse({
      q: "frižider",
      categoryId: CATEGORY,
      minPriceCents: 1000,
      maxPriceCents: 50_000,
      supplierIds: ["org-1", "org-2"],
      attributes: {
        material: ["stainless_steel", "plastic"],
        no_frost: true,
        capacity_l: { min: 100, max: 300 },
      },
      sort: "price",
      dir: "desc",
      page: 3,
      pageSize: 48,
    });
    expect(parsed.attributes?.capacity_l).toEqual({ min: 100, max: 300 });
  });

  describe("price range", () => {
    it("accepts one end, or equal ends", () => {
      expect(searchProductsSchema.safeParse({ minPriceCents: 5 }).success).toBe(
        true,
      );
      expect(searchProductsSchema.safeParse({ maxPriceCents: 5 }).success).toBe(
        true,
      );
      expect(
        searchProductsSchema.safeParse({ minPriceCents: 5, maxPriceCents: 5 })
          .success,
      ).toBe(true);
    });

    it("rejects a minimum above the maximum, naming the field", () => {
      const result = searchProductsSchema.safeParse({
        minPriceCents: 6,
        maxPriceCents: 5,
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["minPriceCents"]);
    });

    it("rejects fractions of a cent and negative prices", () => {
      expect(
        searchProductsSchema.safeParse({ minPriceCents: 1.5 }).success,
      ).toBe(false);
      expect(
        searchProductsSchema.safeParse({ minPriceCents: -1 }).success,
      ).toBe(false);
    });
  });

  describe("attribute filters", () => {
    it("are refused without a category", () => {
      const result = searchProductsSchema.safeParse({
        attributes: { no_frost: true },
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["attributes"]);
    });

    it("an empty attribute object needs no category", () => {
      expect(searchProductsSchema.safeParse({ attributes: {} }).success).toBe(
        true,
      );
    });

    it("refuse a key that is not a valid attribute key", () => {
      for (const key of ["Material", "1abc", "a", "a-b", "x".repeat(42)]) {
        expect(
          searchProductsSchema.safeParse({
            categoryId: CATEGORY,
            attributes: { [key]: true },
          }).success,
        ).toBe(false);
      }
    });

    it("refuse an empty option list, a range without ends, and a minimum above the maximum", () => {
      const bad = (value: unknown) =>
        searchProductsSchema.safeParse({
          categoryId: CATEGORY,
          attributes: { capacity_l: value },
        }).success;
      expect(bad([])).toBe(false);
      expect(bad({})).toBe(false);
      expect(bad({ min: 10, max: 5 })).toBe(false);
      expect(bad({ min: 5, max: 5 })).toBe(true);
      expect(bad({ min: 5 })).toBe(true);
      expect(bad({ max: 5 })).toBe(true);
    });

    it("refuse a range with a key it does not know", () => {
      expect(
        searchProductsSchema.safeParse({
          categoryId: CATEGORY,
          attributes: { capacity_l: { min: 1, gt: 2 } },
        }).success,
      ).toBe(false);
    });
  });

  describe("paging and sorting", () => {
    it("limits the page size and the page", () => {
      const ok = (input: object) =>
        searchProductsSchema.safeParse(input).success;
      expect(ok({ pageSize: SEARCH_MAX_PAGE_SIZE })).toBe(true);
      expect(ok({ pageSize: SEARCH_MAX_PAGE_SIZE + 1 })).toBe(false);
      expect(ok({ pageSize: 0 })).toBe(false);
      expect(ok({ page: 0 })).toBe(false);
      expect(ok({ page: SEARCH_MAX_HITS })).toBe(true);
      expect(ok({ page: SEARCH_MAX_HITS + 1 })).toBe(false);
    });

    it("sorts only by the allow-listed keys", () => {
      for (const sort of ["relevance", "price", "name", "newest"]) {
        expect(searchProductsSchema.safeParse({ sort }).success).toBe(true);
      }
      expect(
        searchProductsSchema.safeParse({ sort: "basePriceCents" }).success,
      ).toBe(false);
      expect(searchProductsSchema.safeParse({ dir: "up" }).success).toBe(false);
    });
  });

  it("limits the supplier list, and a category must be a uuid", () => {
    expect(
      searchProductsSchema.safeParse({
        supplierIds: Array.from({ length: 21 }, (_, i) => `org-${i}`),
      }).success,
    ).toBe(false);
    expect(
      searchProductsSchema.safeParse({ categoryId: "not-a-uuid" }).success,
    ).toBe(false);
  });
});
