import { describe, expect, it } from "vitest";
import { createPoliteClient, PRODUCT_TOKEN, userAgent } from "./client";
import { crawlSource, MAX_PAGES_PER_LISTING } from "./crawl";
import { fakeClock, fakeFetch, type FakeResponse } from "./testing";
import type { ListingPage, Source } from "./types";

const ORIGIN = "https://shop.example";

/** A fake source: the page body is `ids|next`, e.g. `1,2,3|https://shop.example/a?page=2`. */
function parseListing(body: string, pageUrl: string): ListingPage {
  const [ids = "", next = ""] = body.split("|");
  return {
    products: ids
      .split(",")
      .filter(Boolean)
      .map((id) => ({
        sourceId: id,
        name: `Product ${id}`,
        brand: null,
        url: new URL(`/p/${id}`, pageUrl).href,
        imageUrl: null,
        grossPriceCents: 100,
      })),
    rejected: 0,
    nextUrl: next || null,
  };
}

const source: Source = {
  id: "fake",
  listings: [
    { url: `${ORIGIN}/a`, categoryHint: "bar.blenders" },
    { url: `${ORIGIN}/b`, categoryHint: null },
  ],
  parseListing,
};

function run(pages: Record<string, FakeResponse | Error>, limit: number) {
  const clock = fakeClock();
  const fetch = fakeFetch(clock, pages);
  const client = createPoliteClient({
    fetch,
    userAgent: userAgent("someone@example.com"),
    productToken: PRODUCT_TOKEN,
    minDelayMs: 3000,
    clock,
    log: () => {},
  });
  return crawlSource(source, { client, limit, log: () => {} }).then(
    (result) => ({ ...result, fetch }),
  );
}

describe("crawlSource", () => {
  it("fetches robots.txt first, then the listings, 3 s apart, and tags each product", async () => {
    const { products, skipped, fetch } = await run(
      {
        [`${ORIGIN}/robots.txt`]: { body: "User-agent: *\nAllow: /" },
        [`${ORIGIN}/a`]: { body: "1,2" },
        [`${ORIGIN}/b`]: { body: "3" },
      },
      40,
    );
    expect(fetch.calls.map((call) => [call.url, call.at])).toEqual([
      [`${ORIGIN}/robots.txt`, 0],
      [`${ORIGIN}/a`, 3000],
      [`${ORIGIN}/b`, 6000],
    ]);
    expect(skipped).toEqual([]);
    expect(products[0]).toEqual({
      source: "fake",
      sourceId: "1",
      name: "Product 1",
      brand: null,
      url: `${ORIGIN}/p/1`,
      imageUrl: null,
      grossPriceCents: 100,
      currency: "EUR",
      listingUrl: `${ORIGIN}/a`,
      categoryHint: "bar.blenders",
    });
    expect(products.map((p) => p.categoryHint)).toEqual([
      "bar.blenders",
      "bar.blenders",
      null,
    ]);
  });

  it("skips and reports a listing robots.txt disallows, and still reads the other one", async () => {
    const { products, skipped, fetch } = await run(
      {
        [`${ORIGIN}/robots.txt`]: { body: "User-agent: *\nDisallow: /a" },
        [`${ORIGIN}/a`]: { body: "1,2" },
        [`${ORIGIN}/b`]: { body: "3" },
      },
      40,
    );
    expect(fetch.calls.map((call) => call.url)).toEqual([
      `${ORIGIN}/robots.txt`,
      `${ORIGIN}/b`,
    ]);
    expect(skipped).toEqual([
      { url: `${ORIGIN}/a`, reason: "disallowed by robots.txt" },
    ]);
    expect(products.map((p) => p.sourceId)).toEqual(["3"]);
  });

  it("stops at the limit, split evenly over the listings, without fetching more pages than needed", async () => {
    const { products, fetch } = await run(
      {
        [`${ORIGIN}/a`]: { body: `1,2,3,4,5|${ORIGIN}/a?page=2` },
        [`${ORIGIN}/a?page=2`]: { body: "6,7" },
        [`${ORIGIN}/b`]: { body: "8,9,10,11" },
      },
      4,
    );
    expect(products.map((p) => p.sourceId)).toEqual(["1", "2", "8", "9"]);
    expect(fetch.calls.map((call) => call.url)).not.toContain(
      `${ORIGIN}/a?page=2`,
    );
  });

  it("follows the next page while a listing is short, and drops duplicates", async () => {
    const { products } = await run(
      {
        [`${ORIGIN}/a`]: { body: `1,2|${ORIGIN}/a?page=2` },
        [`${ORIGIN}/a?page=2`]: { body: "2,3" },
        [`${ORIGIN}/b`]: { body: "1,4" },
      },
      40,
    );
    expect(products.map((p) => p.sourceId)).toEqual(["1", "2", "3", "4"]);
  });

  it("never follows a next link to another host and stops after the page cap", async () => {
    const pages: Record<string, FakeResponse> = {
      [`${ORIGIN}/a`]: { body: `1|${ORIGIN}/a?page=2` },
      [`${ORIGIN}/a?page=2`]: { body: `2|${ORIGIN}/a?page=3` },
      [`${ORIGIN}/a?page=3`]: { body: `3|${ORIGIN}/a?page=4` },
      [`${ORIGIN}/a?page=4`]: { body: "4" },
      [`${ORIGIN}/b`]: { body: "5|https://elsewhere.example/b?page=2" },
    };
    const { products, fetch } = await run(pages, 40);
    expect(MAX_PAGES_PER_LISTING).toBe(3);
    expect(products.map((p) => p.sourceId)).toEqual(["1", "2", "3", "5"]);
    const hosts = new Set(fetch.calls.map((call) => new URL(call.url).host));
    expect([...hosts]).toEqual(["shop.example"]);
  });

  it("reports a listing that answers with an error and carries on", async () => {
    const { products, skipped } = await run(
      { [`${ORIGIN}/a`]: { status: 404 }, [`${ORIGIN}/b`]: { body: "3" } },
      40,
    );
    expect(skipped).toEqual([{ url: `${ORIGIN}/a`, reason: "HTTP 404" }]);
    expect(products).toHaveLength(1);
  });
});
