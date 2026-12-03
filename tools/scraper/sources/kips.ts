/**
 * Source 2 — kips.me: an Inertia app. Every page carries its data as JSON in
 * `<script data-page="app" type="application/json">`; a listing has `props.products` with 20 products
 * per page and the next page's URL.
 *
 * Markup checked on 03.12.2026 on /kategorija/476/…; the four listing URLs below follow the same
 * `/kategorija/{id}/{slug}` pattern with ids from the site's menu, but were NOT requested yet — a wrong
 * one is logged and skipped by the crawler. fixtures/kips-listing.html.txt mirrors the page with
 * fictional products.
 */
import { z } from "zod";
import { absoluteUrl } from "../html";
import { jsonPriceToCents } from "../price";
import type { ListingPage, ParsedProduct, Source } from "../types";

const pageSchema = z.object({
  props: z.object({
    products: z.object({
      data: z.array(z.unknown()),
      next_page_url: z.string().nullish(),
    }),
  }),
});

// Only the keys we keep; the page sends more (stock steps, wishlist flags), which we do not read.
const productSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  brand: z.string().trim().nullish(),
  price: z.number(),
  image: z.string().nullish(),
});

const DATA_SCRIPT = /<script\b[^>]*\bdata-page="app"[^>]*>([\s\S]*?)<\/script>/;

export function parseKipsListing(body: string, pageUrl: string): ListingPage {
  const empty: ListingPage = { products: [], rejected: 0, nextUrl: null };
  const json = DATA_SCRIPT.exec(body)?.[1];
  if (json === undefined) return empty;

  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return empty;
  }
  const page = pageSchema.safeParse(raw);
  if (!page.success) return empty;

  const products: ParsedProduct[] = [];
  let rejected = 0;
  for (const item of page.data.props.products.data) {
    const parsed = productSchema.safeParse(item);
    const grossPriceCents = parsed.success
      ? jsonPriceToCents(parsed.data.price)
      : null;
    const url = parsed.success
      ? absoluteUrl(`/proizvod/${parsed.data.id}/${parsed.data.slug}`, pageUrl)
      : null;
    if (!parsed.success || grossPriceCents === null || url === null) {
      rejected += 1;
      continue;
    }
    products.push({
      sourceId: String(parsed.data.id),
      name: parsed.data.title,
      brand: parsed.data.brand || null,
      url,
      imageUrl: parsed.data.image
        ? absoluteUrl(parsed.data.image, pageUrl)
        : null,
      grossPriceCents,
    });
  }

  const next = page.data.props.products.next_page_url;
  return {
    products,
    rejected,
    nextUrl: next ? absoluteUrl(next, pageUrl) : null,
  };
}

export const kips: Source = {
  id: "kips",
  listings: [
    {
      url: "https://kips.me/kategorija/902/tanjiri",
      categoryHint: "tableware.plates",
    },
    {
      url: "https://kips.me/kategorija/898/case-i-bokali",
      categoryHint: "tableware.glasses",
    },
    {
      url: "https://kips.me/kategorija/906/escajg",
      categoryHint: "tableware.cutlery",
    },
    {
      url: "https://kips.me/kategorija/470/zamrzivaci",
      categoryHint: "refrigeration.freezers",
    },
  ],
  parseListing: parseKipsListing,
};
