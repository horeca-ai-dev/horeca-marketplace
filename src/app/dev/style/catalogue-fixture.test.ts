import { describe, expect, it } from "vitest";
import { z } from "zod";
import { VAT_RATE_OPTIONS_BPS } from "@/lib/products/product-form";
import { PRODUCT_UNITS } from "@/lib/schemas/product";
import { STOCK_BADGES } from "@/lib/schemas/search";
import {
  SAMPLE_PAGE_COUNT,
  SAMPLE_PAGE_SIZE,
  SAMPLE_TOTAL,
  readCatalogueSample,
  sampleCategoryPath,
  sampleSearchResult,
} from "./catalogue-fixture";

const IMAGE_A = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e6f";
const IMAGE_B = "1c7a8d3f-6b2e-4d4c-8f9a-2b3c4d5e6f70";

describe("the sample ProductSearchResult", () => {
  it("every tile obeys the rules a real product obeys", () => {
    for (const p of sampleSearchResult().items) {
      // The database CHECK `products_qty_rules`.
      expect(p.minOrderQty % p.orderStep, p.sku).toBe(0);
      expect(Number.isInteger(p.basePriceCents)).toBe(true);
      expect(p.basePriceCents).toBeGreaterThan(0);
      expect(VAT_RATE_OPTIONS_BPS).toContain(p.vatRateBps);
      expect(PRODUCT_UNITS).toContain(p.unit);
      for (const uuid of [p.id, p.categoryId, p.mainImage?.imageId]) {
        if (uuid !== undefined) {
          expect(z.uuid().safeParse(uuid).success, uuid).toBe(true);
        }
      }
    }
  });

  it("shows every stock badge, and a tile without a photo", () => {
    const { items } = sampleSearchResult();
    expect(new Set(items.map((p) => p.stock))).toEqual(new Set(STOCK_BADGES));
    expect(items.some((p) => p.mainImage === null)).toBe(true);
  });

  it("low stock and out of stock share a row at 2, 3 and 4 columns", () => {
    const stock = sampleSearchResult().items.map((p) => p.stock);
    const low = stock.indexOf("low_stock");
    expect(stock[low + 1]).toBe("out_of_stock");
    for (const columns of [2, 3, 4]) {
      expect(Math.floor(low / columns)).toBe(Math.floor((low + 1) / columns));
    }
  });

  it("pages: full pages, a short last page, ids unique across pages", () => {
    const pages = Array.from({ length: SAMPLE_PAGE_COUNT }, (_, i) =>
      sampleSearchResult({ page: i + 1 }),
    );
    const items = pages.flatMap((page) => page.items);
    expect(items).toHaveLength(SAMPLE_TOTAL);
    expect(new Set(items.map((p) => p.id)).size).toBe(SAMPLE_TOTAL);
    expect(pages[0]!.items).toHaveLength(SAMPLE_PAGE_SIZE);
    expect(pages.at(-1)!.items.length).toBeLessThan(SAMPLE_PAGE_SIZE);
    expect(pages.map((page) => page.page)).toEqual([1, 2, 3]);
  });

  it.each([0, -1, 99, Number.NaN, 1.5])("page %s is kept in range", (page) => {
    const result = sampleSearchResult({ page });
    expect(result.page).toBeGreaterThanOrEqual(1);
    expect(result.page).toBeLessThanOrEqual(SAMPLE_PAGE_COUNT);
    expect(result.items.length).toBeGreaterThan(0);
  });

  it("the facets count the same products the result does", () => {
    const { facets, total } = sampleSearchResult();
    const sum = (rows: { count: number }[]) =>
      rows.reduce((n, row) => n + row.count, 0);
    expect(sum(facets.categories)).toBe(total);
    expect(sum(facets.suppliers)).toBe(total);
    // The contract: no attribute filters until a category is chosen.
    expect(facets.attributes).toEqual([]);
  });

  it("a chosen category: its path, its sub-categories, one attribute facet of each type", () => {
    const leaf = sampleSearchResult().items[0]!.categoryId;
    const path = sampleCategoryPath(leaf);
    expect(path).toHaveLength(2);
    expect(path.at(-1)!.id).toBe(leaf);

    const root = sampleSearchResult({ categoryId: path[0]!.id });
    expect(root.facets.categories.map((c) => c.id)).toEqual([leaf]);
    expect(root.facets.attributes.map((a) => a.type).sort()).toEqual([
      "boolean",
      "enum",
      "number",
      "number",
    ]);
    // One number facet with bounds, one without (no result has a value).
    const bounds = root.facets.attributes.flatMap((a) =>
      a.type === "number" ? [a.min === null && a.max === null] : [],
    );
    expect(bounds.sort()).toEqual([false, true]);
    expect(sampleSearchResult({ categoryId: leaf }).facets.categories).toEqual(
      [],
    );
  });

  it("an unknown category has no path and shows the roots", () => {
    expect(sampleCategoryPath("nope")).toEqual([]);
    expect(sampleCategoryPath(undefined)).toEqual([]);
    expect(
      sampleSearchResult({ categoryId: "nope" }).facets.categories,
    ).toEqual(sampleSearchResult().facets.categories);
  });

  it("?images= ids go on the tiles in turn; the tile without a photo keeps none", () => {
    const { items } = sampleSearchResult({ imageIds: [IMAGE_A, IMAGE_B] });
    const used = items.map((p) => p.mainImage?.imageId ?? null);
    expect(used[0]).toBe(IMAGE_A);
    expect(used[1]).toBe(IMAGE_B);
    expect(used[2]).toBe(IMAGE_A);
    expect(used).toContain(null);
  });

  it("the empty sample has nothing, facets included", () => {
    const result = sampleSearchResult({ sample: "empty", page: 2 });
    expect(result).toMatchObject({ items: [], total: 0, page: 1 });
    expect(result.facets.priceRange).toBeNull();
  });

  it("an unknown sample name is the results", () => {
    expect(readCatalogueSample("empty")).toBe("empty");
    expect(readCatalogueSample("nope")).toBe("results");
    expect(readCatalogueSample(undefined)).toBe("results");
  });
});
