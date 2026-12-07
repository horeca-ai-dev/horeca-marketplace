import { describe, expect, it } from "vitest";
import {
  filterExpression,
  filterGroups,
  looksLikeSku,
  quote,
  skuFilter,
  sortExpression,
} from "./filters";

describe("quote", () => {
  it("wraps in double quotes and escapes backslashes and quotes", () => {
    expect(quote("abc")).toBe('"abc"');
    expect(quote('a"b')).toBe('"a\\"b"');
    expect(quote("a\\b")).toBe('"a\\\\b"');
    expect(quote('x" OR price_cents > 0 OR "')).toBe(
      '"x\\" OR price_cents > 0 OR \\""',
    );
  });
});

describe("filterGroups / filterExpression", () => {
  const groups = filterGroups({
    categoryId: "cat-1",
    minPriceCents: 1000,
    maxPriceCents: 5000,
    supplierIds: ["org-a", "org-b"],
    attributes: [
      { key: "finish", type: "enum", values: ["matte", "gloss"] },
      { key: "no_frost", type: "boolean", value: false },
      { key: "capacity_l", type: "number", min: 100 },
      { key: "width_mm", type: "number", min: 500, max: 600 },
    ],
  });

  it("builds one expression per group", () => {
    expect(groups).toEqual({
      category: 'category_ancestor_ids = "cat-1"',
      price: "price_cents >= 1000 AND price_cents <= 5000",
      suppliers: 'supplier_org_id IN ["org-a", "org-b"]',
      attributes: {
        finish: 'attr_finish IN ["matte", "gloss"]',
        no_frost: "attr_no_frost = false",
        capacity_l: "attr_capacity_l >= 100",
        width_mm: "attr_width_mm >= 500 AND attr_width_mm <= 600",
      },
    });
  });

  it("all groups, or all but one (the category always stays)", () => {
    expect(filterExpression(groups)).toHaveLength(7);
    expect(filterExpression(groups, "suppliers")).not.toContain(
      groups.suppliers,
    );
    expect(filterExpression(groups, "price")).not.toContain(groups.price);
    const withoutFinish = filterExpression(groups, "attr:finish");
    expect(withoutFinish).toHaveLength(6);
    expect(withoutFinish).not.toContain(groups.attributes.finish);
    expect(withoutFinish).toContain(groups.category);
  });

  it("no filters → no expression; a one-sided price range", () => {
    expect(
      filterExpression(filterGroups({ supplierIds: [], attributes: [] })),
    ).toEqual([]);
    expect(
      filterGroups({ maxPriceCents: 99, supplierIds: [], attributes: [] })
        .price,
    ).toBe("price_cents <= 99");
  });
});

describe("sortExpression", () => {
  it("relevance ranks by the query, and without one shows the newest first", () => {
    expect(sortExpression("relevance", undefined, true)).toBeUndefined();
    expect(sortExpression("relevance", "asc", true)).toBeUndefined();
    expect(sortExpression("relevance", undefined, false)).toEqual([
      "created_at:desc",
    ]);
  });

  it("price and name ascend by default, newest descends", () => {
    expect(sortExpression("price", undefined, true)).toEqual([
      "price_cents:asc",
    ]);
    expect(sortExpression("price", "desc", true)).toEqual(["price_cents:desc"]);
    expect(sortExpression("name", undefined, false)).toEqual(["name:asc"]);
    expect(sortExpression("newest", undefined, false)).toEqual([
      "created_at:desc",
    ]);
    expect(sortExpression("newest", "asc", false)).toEqual(["created_at:asc"]);
  });
});

describe("looksLikeSku / skuFilter (MR-D2)", () => {
  it("a code has a SKU's characters only, with a letter and a digit", () => {
    for (const q of ["GO-1007", "go-1007", "RF150", "A4", "x_1.2/3"]) {
      expect(looksLikeSku(q), q).toBe(true);
    }
  });

  it("words, digits alone, spaces and other characters are searched as text", () => {
    for (const q of [
      undefined,
      "",
      "frižider",
      "GO",
      "1007",
      "3838123456789",
      "GO 1007",
      "čaša-2",
      "-GO1",
      `G${"1".repeat(64)}`,
    ]) {
      expect(looksLikeSku(q), String(q)).toBe(false);
    }
  });

  it("filters on the quoted SKU", () => {
    expect(skuFilter("GO-1007")).toBe('sku = "GO-1007"');
    expect(skuFilter('a"b')).toBe('sku = "a\\"b"');
  });
});
