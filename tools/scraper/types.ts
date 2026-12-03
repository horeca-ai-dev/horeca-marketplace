/**
 * Shared types of the scraper (D11-A3, decision 012 §9).
 *
 * The scraper is a standalone tool: it imports nothing from src/ and is not part of the app image.
 */

/** One product as a listing page shows it. Only catalogue data — nothing about people. */
export type ScrapedProduct = {
  /** Source key, e.g. `tehnomax`. */
  source: string;
  /** The shop's own product id (unique per source). */
  sourceId: string;
  name: string;
  brand: string | null;
  /** The product's page on the shop (not requested by the scraper). */
  url: string;
  /** Recorded only; the scraper never downloads images (see README.md). */
  imageUrl: string | null;
  /** Retail price INCLUDING VAT, in integer cents. D13-A3 derives the net price. */
  grossPriceCents: number;
  currency: "EUR";
  /** The listing page the product was read from. */
  listingUrl: string;
  /** Leaf category of our tree this listing most likely belongs to; a hint for D13-A3. */
  categoryHint: string | null;
};

/** What a parser reads from one listing page (the crawler adds source, listing and hint). */
export type ParsedProduct = Pick<
  ScrapedProduct,
  "sourceId" | "name" | "brand" | "url" | "imageUrl" | "grossPriceCents"
>;

export type ListingPage = {
  products: ParsedProduct[];
  /** Products found in the page that could not be read (no id, name or price). */
  rejected: number;
  /** Next page of the same listing, if the source paginates and we follow it. */
  nextUrl: string | null;
};

export type Listing = { url: string; categoryHint: string | null };

export type Source = {
  id: string;
  listings: Listing[];
  /** Pure: page body in, products out. No network. */
  parseListing(body: string, pageUrl: string): ListingPage;
};

export type Log = (message: string) => void;
