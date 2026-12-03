/**
 * Source 1 — www.tehnomax.me: server-rendered listing pages, one `product-wrap-grid` block per product.
 * A listing shows 60 products, more than we take from one listing, so pagination is not followed.
 *
 * Markup checked on 03.12.2026; fixtures/tehnomax-listing.html.txt mirrors it with fictional products.
 */
import { absoluteUrl, textOf } from "../html";
import { parseEuroPrice } from "../price";
import type { ListingPage, ParsedProduct, Source } from "../types";

const BLOCK_START = 'class="product-wrap-grid';

function first(block: string, pattern: RegExp): string | null {
  return pattern.exec(block)?.[1] ?? null;
}

function parseBlock(block: string, pageUrl: string): ParsedProduct | null {
  const sourceId = first(block, /id="fnc-product-name-(\d+)"/);
  const nameHtml = first(
    block,
    /class="product-name-grid"[^>]*>([\s\S]*?)<\/div>/,
  );
  const brandHtml = first(
    block,
    /class="product-brand-grid"[^>]*>([\s\S]*?)<\/div>/,
  );
  const href = first(block, /<a\s+class="product-link"\s+href="([^"]+)"/);
  const imageSrc = first(block, /<img\b[^>]*\bdata-src="([^"]+)"/);
  // `class="price"` exactly: the crossed-out old price uses `class="old-price"`.
  const priceHtml = first(block, /<div\s+class="price"[^>]*>([\s\S]*?)<\/div>/);

  const name = nameHtml === null ? "" : textOf(nameHtml);
  const url = href === null ? null : absoluteUrl(href, pageUrl);
  const grossPriceCents =
    priceHtml === null ? null : parseEuroPrice(textOf(priceHtml));
  if (!sourceId || !name || !url || grossPriceCents === null) return null;

  const brand = brandHtml === null ? "" : textOf(brandHtml);
  return {
    sourceId,
    name,
    brand: brand || null,
    url,
    imageUrl: imageSrc === null ? null : absoluteUrl(imageSrc, pageUrl),
    grossPriceCents,
  };
}

export function parseTehnomaxListing(
  body: string,
  pageUrl: string,
): ListingPage {
  // Comments first: the shop keeps old prices and SVG headers inside `<!-- … -->`.
  const blocks = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(BLOCK_START)
    .slice(1);
  const products: ParsedProduct[] = [];
  let rejected = 0;
  for (const block of blocks) {
    const product = parseBlock(block, pageUrl);
    if (product) products.push(product);
    else rejected += 1;
  }
  return { products, rejected, nextUrl: null };
}

export const tehnomax: Source = {
  id: "tehnomax",
  listings: [
    {
      url: "https://www.tehnomax.me/mali-kucni-aparati/blenderi",
      categoryHint: "bar.blenders",
    },
    {
      url: "https://www.tehnomax.me/mali-kucni-aparati/espreso-aparati-za-kafu",
      categoryHint: "bar.coffee_machines",
    },
    {
      url: "https://www.tehnomax.me/mali-kucni-aparati/ledomati",
      categoryHint: "bar.ice_makers",
    },
    {
      url: "https://www.tehnomax.me/bijela-tehnika/zamrzivaci",
      categoryHint: "refrigeration.freezers",
    },
  ],
  parseListing: parseTehnomaxListing,
};
