/**
 * The product document in Meilisearch and the index settings (decision 10.8) — pure, no database, no network.
 *
 * Postgres is the source of truth (rule 12). The index holds only VISIBLE products — active, of an approved supplier —
 * and only what search needs: text to match, values to filter, sort and count by. Results are re-read from Postgres
 * by id, so the index never has to be the final word on a price or a name.
 *
 * Diacritics: Meilisearch folds č ć š ž đ to c c s z d, so "frizider" finds "frižider" and "hladenje" finds "hlađenje".
 * But Montenegrin keyboards without đ type "dj", and "hladjenje" → "hladenje" is only a typo match (none for short
 * words: "djak" never found "Đak"). So a document whose text has an đ also carries that text with đ → dj
 * (`search_dj`). The query needs no change.
 *
 * Sorting by name needs no folded copy: Meilisearch compares the normalised value, so „Čaša" sorts between „Bar" and
 * „Frižider" (checked in tests/integration/search-products.test.ts; mentor review MR-D2 assumed byte order).
 */
import type { StockBadge } from "@/lib/schemas/search";

export const PRODUCTS_INDEX = "products";

/** `attr_<key>`: an attribute value in the index (filter, sort, facet). */
export const attributeField = (key: string) => `attr_${key}` as const;

/** Long descriptions are cut: search needs the start, the product page reads the full text from Postgres. */
export const DESCRIPTION_MAX_CHARS = 1000;

export type ProductDocument = {
  id: string;
  supplier_org_id: string;
  supplier_name: string;
  category_id: string;
  /** Root … leaf, the leaf included: "category X and below" is `category_ancestor_ids = X`. */
  category_ancestor_ids: string[];
  category_names: string[];
  name: string;
  brand: string | null;
  sku: string;
  gtin: string | null;
  mpn: string | null;
  description: string | null;
  /** Net base price in cents (only the base price is indexed — buyer prices are not searchable). */
  price_cents: number;
  unit: string;
  /** Unix seconds; "newest" sorts by it. */
  created_at: number;
  stock: StockBadge;
  /** The text with đ → dj; only present when the text has an đ. */
  search_dj?: string;
  [attribute: `attr_${string}`]: string | number | boolean;
};

/** What `toProductDocument` needs, already read from Postgres. */
export type ProductSource = {
  id: string;
  supplierOrgId: string;
  supplierName: string;
  categoryId: string;
  /** Root … leaf, the leaf included. */
  categoryPath: { id: string; name: string }[];
  name: string;
  brand: string | null;
  sku: string;
  gtin: string | null;
  mpn: string | null;
  description: string | null;
  basePriceCents: number;
  unit: string;
  createdAt: Date;
  attributes: Record<string, string | number | boolean>;
  stock: StockBadge;
};

/** The attribute definitions that apply to the product (its category and ancestors). */
export type IndexedDefinition = {
  key: string;
  filterable: boolean;
  sortable: boolean;
  isActive: boolean;
};

/** đ → dj, Đ → Dj. */
export function foldDj(text: string): string {
  return text.replace(/đ/g, "dj").replace(/Đ/g, "Dj");
}

export function toProductDocument(
  source: ProductSource,
  definitions: readonly IndexedDefinition[],
): ProductDocument {
  const description =
    source.description === null
      ? null
      : source.description.slice(0, DESCRIPTION_MAX_CHARS);
  const categoryNames = source.categoryPath.map((c) => c.name);

  const document: ProductDocument = {
    id: source.id,
    supplier_org_id: source.supplierOrgId,
    supplier_name: source.supplierName,
    category_id: source.categoryId,
    category_ancestor_ids: source.categoryPath.map((c) => c.id),
    category_names: categoryNames,
    name: source.name,
    brand: source.brand,
    sku: source.sku,
    gtin: source.gtin,
    mpn: source.mpn,
    description,
    price_cents: source.basePriceCents,
    unit: source.unit,
    created_at: Math.floor(source.createdAt.getTime() / 1000),
    stock: source.stock,
  };

  // Only values that a filter, a sort or a facet can use; a deactivated definition is hidden from filters.
  for (const definition of definitions) {
    if (!definition.isActive) continue;
    if (!definition.filterable && !definition.sortable) continue;
    const value = source.attributes[definition.key];
    if (value !== undefined) document[attributeField(definition.key)] = value;
  }

  const text = [source.name, source.brand, ...categoryNames, description]
    .filter((part): part is string => Boolean(part))
    .join(" ");
  if (/[đĐ]/.test(text)) document.search_dj = foldDj(text);

  return document;
}

/**
 * The index settings. Filterable / sortable `attr_*` fields come from the attribute definitions (any active definition
 * with that key that is filterable / sortable), so they change when the admin changes a definition.
 */
export function productIndexSettings(
  definitions: readonly IndexedDefinition[],
) {
  const active = definitions.filter((d) => d.isActive);
  const keys = (pick: (d: IndexedDefinition) => boolean) =>
    [...new Set(active.filter(pick).map((d) => attributeField(d.key)))].sort();

  return {
    // Order = weight: a match in the name counts more than one in the description.
    searchableAttributes: [
      "name",
      "brand",
      "sku",
      "gtin",
      "mpn",
      "category_names",
      "search_dj",
      "description",
    ],
    filterableAttributes: [
      "category_ancestor_ids",
      "supplier_org_id",
      "price_cents",
      // Only for a query that looks like a code: "GO-1007" → exactly that SKU (`skuFilter`).
      "sku",
      ...keys((d) => d.filterable),
    ],
    sortableAttributes: [
      "price_cents",
      "name",
      "created_at",
      ...keys((d) => d.sortable),
    ],
    // `sort` right after `words` (MR-D2): with search text, "price ascending" orders every product that matches the
    // words by price. Meilisearch's default puts `sort` after typo / proximity / attribute, so it only sorted inside
    // groups of equal relevance and a cheap product matched in the description came after dear ones matched in the
    // name. Without a sort the order is the default one.
    rankingRules: [
      "words",
      "sort",
      "typo",
      "proximity",
      "attribute",
      "exactness",
    ],
    // Results are re-read from Postgres: the index hands out ids only.
    displayedAttributes: ["id"],
    // A SKU or GTIN is a code: "RF-150" must not find "RF-151".
    typoTolerance: { disableOnAttributes: ["sku", "gtin"] },
    pagination: { maxTotalHits: 1000 },
    faceting: { maxValuesPerFacet: 100 },
  };
}
