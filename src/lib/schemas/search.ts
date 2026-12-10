/**
 * Catalogue search — the contract between the catalogue screens (D7-A1 list, D7-A2 detail) and the server
 * (`searchProducts` in `src/server/search`, `getProductDetail` in `src/server/domain`). Written first (D7-B2a) so the
 * screens can be built while the real search is implemented (D7-B1 index and sync, D7-B2b the search itself).
 *
 * Shared by UI and server (CLAUDE.md rule 13): the screen parses the URL parameters with `searchProductsSchema`, the
 * server parses again. Unknown keys are rejected. Money is an integer number of cents (rule 7), net of VAT: the
 * search only knows the BASE price, so a buyer's own price is not filterable or sortable (decision 10.8).
 *
 * What a schema cannot know is checked by the server against the database (agreed with D7-A1 on 29.11):
 *   - an unknown or inactive category (or one under an inactive parent) → NotFound
 *   - an attribute filter that is not an active filterable attribute of the category, or a supplier that is no longer
 *     visible → IGNORED and listed in `ignoredFilters` (a stale bookmark must not break the page)
 *   - a filter of the wrong shape for its attribute (a range on an enum, an option the attribute does not have)
 *     → `Validation`
 */
import { z } from "zod";
import type { PriceTier, YourPrice } from "./pricing";
import type { PRODUCT_UNITS, ProductStatusValue } from "./product";

// ───────────────────────── filters ─────────────────────────

/** `relevance` ranks by the query; without a query it behaves like `newest`. */
export const SEARCH_SORT_KEYS = [
  "relevance",
  "price",
  "name",
  "newest",
] as const;
export type SearchSortKey = (typeof SEARCH_SORT_KEYS)[number];

export const SEARCH_DEFAULT_PAGE_SIZE = 24;
export const SEARCH_MAX_PAGE_SIZE = 60;
/** Meilisearch only pages through the first 1,000 hits (`maxTotalHits`); `total` never exceeds it. */
export const SEARCH_MAX_HITS = 1000;
/** How many suppliers, or options of one enum attribute, one filter may name. */
export const FILTER_VALUES_MAX = 20;

const MAX_PRICE_CENTS = 100_000_000; // same ceiling as `products.basePriceCents`

/** The same format as `category_attributes.key` (a database CHECK). */
const attributeKey = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);

/** A number attribute: from `min`, up to `max`, or both (ends included). */
const numberRange = z
  .strictObject({
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .refine((range) => range.min !== undefined || range.max !== undefined, {
    error: "Give a minimum, a maximum or both.",
  })
  .refine(
    (range) =>
      range.min === undefined ||
      range.max === undefined ||
      range.min <= range.max,
    { error: "The minimum cannot be above the maximum." },
  );

/**
 * One attribute filter, by the attribute's type:
 *   enum     → a list of option values; a product matches when it has ANY of them
 *   boolean  → `true` or `false`
 *   number   → a `{ min?, max? }` range
 * (`text` attributes are not filterable.)
 */
export const attributeFilterSchema = z.union([
  z.boolean(),
  z.array(z.string().min(1).max(100)).min(1).max(FILTER_VALUES_MAX),
  numberRange,
]);
export type AttributeFilter = z.infer<typeof attributeFilterSchema>;

export const searchProductsSchema = z
  .strictObject({
    /** Free text. Empty = no text, browse by filters. Typos are tolerated (not in SKU / GTIN); č ć š ž đ may be typed with or without the mark. */
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((value) => value || undefined),
    /**
     * Any category, not only a leaf: it means "this category and everything below it". Needed for `attributes`,
     * because only then do the attribute definitions of the screen's filters exist.
     */
    categoryId: z.uuid().optional(),
    minPriceCents: z.number().int().min(0).max(MAX_PRICE_CENTS).optional(),
    maxPriceCents: z.number().int().min(0).max(MAX_PRICE_CENTS).optional(),
    /** Organization ids; a product matches when it belongs to ANY of them. */
    supplierIds: z
      .array(z.string().min(1).max(64))
      .max(FILTER_VALUES_MAX)
      .optional(),
    /** attribute key → filter. Only together with `categoryId`. Different keys must ALL match. */
    attributes: z.record(attributeKey, attributeFilterSchema).optional(),
    sort: z.enum(SEARCH_SORT_KEYS).default("relevance"),
    /** Ignored for `relevance`; ascending when left out (`newest` is descending when left out). */
    dir: z.enum(["asc", "desc"]).optional(),
    page: z.number().int().min(1).max(SEARCH_MAX_HITS).default(1),
    pageSize: z
      .number()
      .int()
      .min(1)
      .max(SEARCH_MAX_PAGE_SIZE)
      .default(SEARCH_DEFAULT_PAGE_SIZE),
  })
  .refine(
    (f) =>
      f.minPriceCents === undefined ||
      f.maxPriceCents === undefined ||
      f.minPriceCents <= f.maxPriceCents,
    {
      path: ["minPriceCents"],
      error: "The lowest price cannot be above the highest price.",
    },
  )
  .refine(
    (f) =>
      f.attributes === undefined ||
      Object.keys(f.attributes).length === 0 ||
      f.categoryId !== undefined,
    {
      path: ["attributes"],
      error: "Choose a category before filtering by its attributes.",
    },
  );

export type SearchProductsInput = z.input<typeof searchProductsSchema>;
export type SearchProductsFilters = z.output<typeof searchProductsSchema>;

// ───────────────────────── results ─────────────────────────

/**
 * What the stock badge says. Buyers never see the exact quantity (the cache is up to 5 minutes old, and suppliers
 * would see each other's stock): `low_stock` = 1 to `LOW_STOCK_THRESHOLD` (5) pieces; `unknown` = the supplier's
 * stock service did not answer ("availability unknown"). The rule is `stockBadgeOf` in `src/server/domain/stock.ts`.
 */
export const STOCK_BADGES = [
  "in_stock",
  "low_stock",
  "out_of_stock",
  "unknown",
] as const;
export type StockBadge = (typeof STOCK_BADGES)[number];

type ProductUnit = (typeof PRODUCT_UNITS)[number];

/** One product in the results list. Read from Postgres (as the actor), never from the search index. */
export type ProductCard = {
  id: string;
  supplierOrgId: string;
  supplierName: string;
  /** The leaf category the product lives on. */
  categoryId: string;
  categoryName: string;
  sku: string;
  name: string;
  brand: string | null;
  unit: ProductUnit;
  /** Net unit price in cents (base price). */
  basePriceCents: number;
  vatRateBps: number;
  minOrderQty: number;
  orderStep: number;
  stock: StockBadge;
  /** The first `ready` image (lowest position); `null` = show a placeholder. */
  mainImage: { imageId: string; alt: string | null } | null;
};

/** A count for one value of a filter, over the results as they are now (the filter's own choice not applied). */
export type FacetCount = { value: string; label: string; count: number };

export type AttributeFacet =
  | {
      key: string;
      label: string;
      type: "enum";
      unit: string | null;
      /** `value` is the option value (what goes in the filter), `label` the Montenegrin name. */
      values: FacetCount[];
    }
  | {
      key: string;
      label: string;
      type: "boolean";
      trueCount: number;
      falseCount: number;
    }
  | {
      key: string;
      label: string;
      type: "number";
      unit: string | null;
      /**
       * The lowest and highest value among the results (without this attribute's own range); a hint for the range
       * input. `null` when no result has a value — the facet is still returned, so its input never disappears.
       */
      min: number | null;
      max: number | null;
    };

export type SearchFacets = {
  /** The direct sub-categories of the chosen category (the roots when none is chosen), with their counts. */
  categories: { id: string; name: string; count: number }[];
  suppliers: { id: string; name: string; count: number }[];
  /** `null` = no results. */
  priceRange: { minCents: number; maxCents: number } | null;
  /** Filterable attributes of the chosen category. Empty when no category is chosen. */
  attributes: AttributeFacet[];
};

export type ProductSearchResult = {
  items: ProductCard[];
  /** All matching products, at most `SEARCH_MAX_HITS`. The number of pages is `Math.ceil(total / pageSize)`. */
  total: number;
  page: number;
  pageSize: number;
  facets: SearchFacets;
  /**
   * Filters that were dropped because they are stale (an old bookmark): attribute keys that are no longer an active
   * filterable attribute of the category, and supplier ids that are no longer visible. The screen can remove them
   * from the URL. Empty lists when nothing was dropped.
   */
  ignoredFilters: { attributes: string[]; suppliers: string[] };
};

/** The product page. */
export type ProductDetail = Omit<ProductCard, "mainImage"> & {
  status: ProductStatusValue;
  description: string | null;
  gtin: string | null;
  mpn: string | null;
  /** From the root down to the product's leaf category — the breadcrumb. */
  categoryPath: { id: string; name: string }[];
  /** `ready` images only, main image first. */
  images: {
    imageId: string;
    alt: string | null;
    width: number | null;
    height: number | null;
  }[];
  /** Active attribute definitions that have a value, in the definitions' order. */
  attributes: {
    key: string;
    label: string;
    unit: string | null;
    value: string | number | boolean;
    /** The Montenegrin name of the option, for an enum attribute; `null` otherwise. */
    valueLabel: string | null;
  }[];
  /** When the supplier's stock service was last asked (ISO 8601); `null` = never. */
  stockFetchedAt: string | null;
  /** Stretch S1: the product's volume tiers, ascending by `minQuantity`; `[]` = none. Every organization sees them. */
  priceTiers: PriceTier[];
  /** Stretch S1: the ACTOR's own buyer price valid today („Vaša cijena"); `null` = none, or not a buyer. */
  yourPrice: YourPrice | null;
};
