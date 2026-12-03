import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTehnomaxListing, tehnomax } from "./tehnomax";

const PAGE_URL = "https://www.tehnomax.me/mali-kucni-aparati/blenderi";
const fixture = readFileSync(
  new URL("../fixtures/tehnomax-listing.html.txt", import.meta.url),
  "utf8",
);

describe("parseTehnomaxListing", () => {
  const page = parseTehnomaxListing(fixture, PAGE_URL);

  it("reads id, name, brand, URL, image and price of a product block", () => {
    expect(page.products[0]).toEqual({
      sourceId: "10001",
      name: "BLENDER DURMITOR BD-100",
      brand: "DURMITOR",
      url: "https://www.tehnomax.me/mali-kucni-aparati/blenderi/blender-durmitor-bd-100.html",
      imageUrl:
        "https://www.tehnomax.me/UserFiles/products/2026/001/medium/10001_aaa.webp",
      // 55,25 € — not the commented-out old price (65,00 €) and not the instalment (1,72 €).
      grossPriceCents: 5525,
    });
  });

  it("decodes entities, resolves a relative link and takes the current price, not the old one", () => {
    expect(page.products[1]).toMatchObject({
      sourceId: "10002",
      name: 'ZAMRZIVAČ MORAČA ZM-300, 300 L "NO FROST"',
      brand: "MORAČA & SIN",
      url: "https://www.tehnomax.me/bijela-tehnika/zamrzivaci/zamrzivac-moraca-zm-300.html",
      grossPriceCents: 124900,
    });
  });

  it("counts a product without a price as unreadable instead of inventing one", () => {
    expect(page.products.map((p) => p.sourceId)).toEqual([
      "10001",
      "10002",
      "10004",
    ]);
    expect(page.rejected).toBe(1);
  });

  it("keeps a product with no brand and no image, and ignores the template after the grid", () => {
    expect(page.products[2]).toMatchObject({
      sourceId: "10004",
      brand: null,
      imageUrl: null,
      grossPriceCents: 18990,
    });
  });

  it("does not paginate and returns nothing for a page without products", () => {
    expect(page.nextUrl).toBeNull();
    expect(parseTehnomaxListing("<html></html>", PAGE_URL)).toEqual({
      products: [],
      rejected: 0,
      nextUrl: null,
    });
  });
});

describe("tehnomax source", () => {
  it("lists https listing URLs on one host, each with a category hint", () => {
    for (const listing of tehnomax.listings) {
      expect(new URL(listing.url).origin).toBe("https://www.tehnomax.me");
      expect(listing.categoryHint).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    }
  });
});
