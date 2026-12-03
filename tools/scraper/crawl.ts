/**
 * Walks a source's listings through the polite client and collects up to `limit` products,
 * spread evenly over the listings. Pure orchestration: parsing lives in sources/, HTTP in client.ts.
 */
import type { PoliteClient } from "./client";
import type { Log, ScrapedProduct, Source } from "./types";

/** A listing is never followed further than this, whatever its "next" links say. */
export const MAX_PAGES_PER_LISTING = 3;

export type CrawlResult = {
  products: ScrapedProduct[];
  /** URLs that were not read, with the reason (robots.txt, HTTP status, …). */
  skipped: { url: string; reason: string }[];
};

export async function crawlSource(
  source: Source,
  options: { client: PoliteClient; limit: number; log: Log },
): Promise<CrawlResult> {
  const { client, limit, log } = options;
  const perListing = Math.ceil(limit / Math.max(source.listings.length, 1));
  const products: ScrapedProduct[] = [];
  const skipped: CrawlResult["skipped"] = [];
  const seen = new Set<string>();

  for (const listing of source.listings) {
    let taken = 0;
    let pageUrl: string | null = listing.url;
    const origin = new URL(listing.url).origin;

    for (
      let page = 0;
      pageUrl !== null &&
      page < MAX_PAGES_PER_LISTING &&
      taken < perListing &&
      products.length < limit;
      page += 1
    ) {
      const result = await client.get(pageUrl);
      if (!result.ok) {
        log(`skip ${pageUrl}: ${result.reason}`);
        skipped.push({ url: pageUrl, reason: result.reason });
        break;
      }
      const parsed = source.parseListing(result.body, pageUrl);
      log(
        `read ${pageUrl}: ${parsed.products.length} products` +
          (parsed.rejected ? `, ${parsed.rejected} unreadable` : ""),
      );
      for (const product of parsed.products) {
        if (taken >= perListing || products.length >= limit) break;
        if (seen.has(product.sourceId)) continue;
        seen.add(product.sourceId);
        taken += 1;
        products.push({
          source: source.id,
          ...product,
          currency: "EUR",
          listingUrl: listing.url,
          categoryHint: listing.categoryHint,
        });
      }
      // Stay on the listing's own host, whatever the page links to.
      pageUrl =
        parsed.nextUrl !== null && new URL(parsed.nextUrl).origin === origin
          ? parsed.nextUrl
          : null;
    }
  }
  return { products, skipped };
}
