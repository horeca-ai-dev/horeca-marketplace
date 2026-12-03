import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { kips, parseKipsListing } from "./kips";

const PAGE_URL = "https://kips.me/kategorija/902/tanjiri";
const fixture = readFileSync(
  new URL("../fixtures/kips-listing.html.txt", import.meta.url),
  "utf8",
);

describe("parseKipsListing", () => {
  const page = parseKipsListing(fixture, PAGE_URL);

  it("reads products from the page's embedded JSON", () => {
    expect(page.products[0]).toEqual({
      sourceId: "50001",
      name: "TANJIR PLITKI LOVĆEN 27CM",
      brand: "LOVĆEN",
      url: "https://kips.me/proizvod/50001/tanjir-plitki-lovcen-27cm",
      imageUrl:
        "https://kips.me/media/images/thumbnails/tanjir-plitki-lovcen-27cm-900001-aaa.webp",
      grossPriceCents: 349,
    });
  });

  it("accepts a missing brand and image, and prices with 0 or 1 decimals", () => {
    expect(page.products[1]).toMatchObject({
      sourceId: "50002",
      name: 'ČAŠA ZA VODU "IZVOR" 300ML 6/1',
      brand: null,
      imageUrl: null,
      grossPriceCents: 1200, // the current price, not original_price
    });
    expect(page.products[2]?.grossPriceCents).toBe(124990);
  });

  it("counts products with a zero price or an empty name as unreadable", () => {
    expect(page.products).toHaveLength(3);
    expect(page.rejected).toBe(2);
  });

  it("returns the next page's URL", () => {
    expect(page.nextUrl).toBe("https://kips.me/kategorija/902/tanjiri?page=2");
  });

  it("returns nothing for a page without the data script, with broken JSON or another shape", () => {
    const empty = { products: [], rejected: 0, nextUrl: null };
    const script = (json: string) =>
      `<script data-page="app" type="application/json">${json}</script>`;
    expect(parseKipsListing("<html></html>", PAGE_URL)).toEqual(empty);
    expect(parseKipsListing(script("{not json"), PAGE_URL)).toEqual(empty);
    expect(
      parseKipsListing(script('{"component":"Home","props":{}}'), PAGE_URL),
    ).toEqual(empty);
  });
});

describe("kips source", () => {
  it("lists https listing URLs on one host, each with a category hint", () => {
    for (const listing of kips.listings) {
      expect(new URL(listing.url).origin).toBe("https://kips.me");
      expect(listing.categoryHint).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    }
  });
});
