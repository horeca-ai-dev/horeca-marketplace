/**
 * The buyer catalogue's state ⇄ its URL (D7-A1; DESIGN.md → "All state in the URL").
 *
 * Top-level parameters are named after the keys of `searchProductsSchema`:
 *
 *   ?q=…  ?categoryId=<uuid>  ?minPriceCents=…  ?maxPriceCents=…  ?supplierIds=a&supplierIds=b
 *   ?sort=price|name|newest  ?dir=desc  ?page=2
 *
 * Attribute filters say their type in the parameter name, so the URL can be read without the category's
 * attribute definitions (an enum option called "true" stays an enum value):
 *
 *   ?attr.<key>=v1&attr.<key>=v2     enum: any of the values
 *   ?attr.<key>.is=true|false        boolean
 *   ?attr.<key>.min=…  .max=…        number range
 *
 * An attribute key cannot contain a dot (`category_attributes_key_format`: ^[a-z][a-z0-9_]{1,40}$), so the
 * dot is a safe separator.
 *
 * Reading is LENIENT: whatever `searchProductsSchema` rejects is dropped (an old link, a typo), never an
 * error page — the result is always a valid filter object. Writing is CANONICAL: defaults are left out
 * (relevance, ascending, page 1) and the parameters come in a fixed order. `pageSize` is not in the URL.
 * Parameters the catalogue does not own are kept as they are.
 *
 * Pure functions; the server parses the filters again (rule 13).
 */
import {
  SEARCH_SORT_KEYS,
  searchProductsSchema,
  type AttributeFilter,
  type ProductSearchResult,
  type SearchProductsFilters,
  type SearchProductsInput,
  type SearchSortKey,
} from "@/lib/schemas/search";
import { CATALOGUE_HREF, CATEGORY_PARAM } from "./catalogue-href";

type Key = keyof SearchProductsInput;

export const CATALOGUE_PARAMS = {
  q: "q",
  categoryId: CATEGORY_PARAM,
  minPriceCents: "minPriceCents",
  maxPriceCents: "maxPriceCents",
  supplierIds: "supplierIds",
  sort: "sort",
  dir: "dir",
  page: "page",
} as const satisfies Partial<Record<Key, Key>>;

export const ATTRIBUTE_PREFIX = "attr.";
const BOOLEAN_SUFFIX = "is";
const MIN_SUFFIX = "min";
const MAX_SUFFIX = "max";

/** The same format as the schema's attribute key (and the database CHECK). */
const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{1,40}$/;
const WHOLE_NUMBER = /^\d{1,9}$/;
/** Plain decimals only: what `String(number)` writes back unchanged in meaning (no exponent form). */
const DECIMAL = /^-?\d{1,12}(\.\d{1,6})?$/;

/** Can this number be written into the URL and read back unchanged (a plain decimal, up to 6 decimals)? */
export function isUrlNumber(value: number): boolean {
  return DECIMAL.test(String(value));
}

/**
 * How many suppliers, or options of one enum attribute, a filter may name — the schema's limit (it does
 * not export one; catalogue-url.test.ts fails if the two drift apart).
 */
export const FILTER_VALUES_MAX = 20;

/** Sorts that have a direction; `relevance` has none and `newest` is always newest first. */
const DIRECTED_SORTS: readonly SearchSortKey[] = ["price", "name"];

const OWNED = new Set<string>(Object.values(CATALOGUE_PARAMS));
const owns = (name: string) =>
  OWNED.has(name) || name.startsWith(ATTRIBUTE_PREFIX);

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

/** A page's `searchParams` prop → URLSearchParams (repeated parameters stay repeated). */
export function toUrlSearchParams(record: SearchParamsRecord): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(record)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) params.append(name, item);
    }
  }
  return params;
}

const decimal = (text: string | null): number | undefined => {
  if (text === null || !DECIMAL.test(text)) return undefined;
  const value = Number(text);
  return value === 0 ? 0 : value; // never -0
};

const whole = (text: string | null): number | undefined =>
  text !== null && WHOLE_NUMBER.test(text) ? Number(text) : undefined;

/** The `attr.*` parameters → attribute filters. A key written in two forms at once is dropped. */
function readAttributes(
  params: URLSearchParams,
): Record<string, AttributeFilter> {
  const keys = new Set<string>();
  for (const name of params.keys()) {
    if (!name.startsWith(ATTRIBUTE_PREFIX)) continue;
    const key = name.slice(ATTRIBUTE_PREFIX.length).split(".")[0] ?? "";
    if (ATTRIBUTE_KEY.test(key)) keys.add(key);
  }

  const attributes: Record<string, AttributeFilter> = {};
  for (const key of [...keys].sort()) {
    const name = ATTRIBUTE_PREFIX + key;
    const values = [...new Set(params.getAll(name))].filter(Boolean);
    const is = params.get(`${name}.${BOOLEAN_SUFFIX}`);
    const min = decimal(params.get(`${name}.${MIN_SUFFIX}`));
    const max = decimal(params.get(`${name}.${MAX_SUFFIX}`));

    const isEnum = values.length > 0;
    const isBoolean = is === "true" || is === "false";
    const isRange = min !== undefined || max !== undefined;
    if (Number(isEnum) + Number(isBoolean) + Number(isRange) !== 1) continue;

    if (isEnum) attributes[key] = values;
    else if (isBoolean) attributes[key] = is === "true";
    else {
      attributes[key] = {
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
      };
    }
  }
  return attributes;
}

/** Remove from the candidate what one validation issue points at. */
function dropIssue(candidate: SearchProductsInput, path: PropertyKey[]): void {
  const [field, attributeKey] = path;
  if (field === "attributes" && typeof attributeKey === "string") {
    delete candidate.attributes?.[attributeKey];
  } else if (field === "minPriceCents" || field === "maxPriceCents") {
    // A range that contradicts itself has no "right half": both ends go.
    delete candidate.minPriceCents;
    delete candidate.maxPriceCents;
  } else if (typeof field === "string" && field in candidate) {
    delete candidate[field as Key];
  } else {
    // An issue we cannot place: start from nothing rather than loop.
    for (const key of Object.keys(candidate)) delete candidate[key as Key];
  }
}

/** The URL → valid filters. Never throws; what is not valid is dropped. */
export function readCatalogueQuery(
  query: URLSearchParams | string,
): SearchProductsFilters {
  const params = new URLSearchParams(query);
  const P = CATALOGUE_PARAMS;

  const supplierIds = [...new Set(params.getAll(P.supplierIds))].filter(
    Boolean,
  );
  const attributes = readAttributes(params);
  const sort = SEARCH_SORT_KEYS.find((key) => key === params.get(P.sort));
  const descending =
    sort !== undefined &&
    DIRECTED_SORTS.includes(sort) &&
    params.get(P.dir) === "desc";

  const candidate: SearchProductsInput = {
    q: params.get(P.q) ?? undefined,
    categoryId: params.get(P.categoryId) || undefined,
    minPriceCents: whole(params.get(P.minPriceCents)),
    maxPriceCents: whole(params.get(P.maxPriceCents)),
    ...(supplierIds.length > 0 && { supplierIds }),
    ...(Object.keys(attributes).length > 0 && { attributes }),
    ...(sort && { sort }),
    ...(descending && { dir: "desc" as const }),
    page: whole(params.get(P.page)),
  };

  // Field issues come first, the cross-field rules (price range, attributes need a category) only once
  // the fields are valid — hence more than one pass.
  for (let pass = 0; pass < 4; pass += 1) {
    const result = searchProductsSchema.safeParse(candidate);
    if (result.success) return normalise(result.data);
    for (const issue of result.error.issues) dropIssue(candidate, issue.path);
  }
  return searchProductsSchema.parse({});
}

/** One shape for one state, so two equal states are equal objects. */
function normalise(filters: SearchProductsFilters): SearchProductsFilters {
  const next = { ...filters };
  if (next.attributes && Object.keys(next.attributes).length === 0) {
    delete next.attributes;
  }
  for (const key of Object.keys(next) as Key[]) {
    if (next[key] === undefined) delete next[key];
  }
  return next;
}

/** Write the catalogue's own parameters into `params` (everything else in it is left alone). */
function writeCatalogueParams(
  params: URLSearchParams,
  filters: SearchProductsFilters,
): void {
  const P = CATALOGUE_PARAMS;
  for (const name of [...params.keys()]) if (owns(name)) params.delete(name);

  if (filters.q) params.set(P.q, filters.q);
  if (filters.categoryId) params.set(P.categoryId, filters.categoryId);
  if (filters.minPriceCents !== undefined) {
    params.set(P.minPriceCents, String(filters.minPriceCents));
  }
  if (filters.maxPriceCents !== undefined) {
    params.set(P.maxPriceCents, String(filters.maxPriceCents));
  }
  for (const id of filters.supplierIds ?? []) params.append(P.supplierIds, id);

  for (const key of Object.keys(filters.attributes ?? {}).sort()) {
    const filter = filters.attributes![key]!;
    const name = ATTRIBUTE_PREFIX + key;
    if (typeof filter === "boolean") {
      params.set(`${name}.${BOOLEAN_SUFFIX}`, String(filter));
    } else if (Array.isArray(filter)) {
      for (const value of filter) params.append(name, value);
    } else {
      if (filter.min !== undefined) {
        params.set(`${name}.${MIN_SUFFIX}`, String(filter.min));
      }
      if (filter.max !== undefined) {
        params.set(`${name}.${MAX_SUFFIX}`, String(filter.max));
      }
    }
  }

  if (filters.sort !== "relevance") params.set(P.sort, filters.sort);
  if (filters.dir === "desc" && DIRECTED_SORTS.includes(filters.sort)) {
    params.set(P.dir, "desc");
  }
  if (filters.page > 1) params.set(P.page, String(filters.page));
}

/**
 * The link to a catalogue state. `currentQuery` is the URL as it is now: parameters the catalogue does
 * not own (on /dev/style: `product`, `images`) are carried over.
 */
export function catalogueHref(
  pathname: string,
  currentQuery: URLSearchParams | string,
  filters: SearchProductsFilters,
): string {
  const params = new URLSearchParams(currentQuery);
  writeCatalogueParams(params, filters);
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

// ───────────────────────── changes ─────────────────────────

/** What a filter control may change; sort and page have their own functions. */
export type FilterChange = Partial<
  Pick<
    SearchProductsFilters,
    | "q"
    | "categoryId"
    | "minPriceCents"
    | "maxPriceCents"
    | "supplierIds"
    | "attributes"
  >
>;

/**
 * Change the query or filters (`undefined` removes one). Always back to page 1 — the old page may not
 * exist in the new result. Another category drops the attribute filters: they belong to the category
 * they were chosen in.
 */
export function changeFilters(
  filters: SearchProductsFilters,
  change: FilterChange,
): SearchProductsFilters {
  const next = { ...filters, ...change, page: 1 };
  if ("categoryId" in change && change.categoryId !== filters.categoryId) {
    next.attributes = change.attributes;
  }
  if (!next.supplierIds?.length) delete next.supplierIds;
  return normalise(next);
}

/**
 * The filters without the ones the server ignored as stale (`ProductSearchResult.ignoredFilters`: attribute
 * keys that are no longer filterable attributes of the category, suppliers that are no longer visible) —
 * what the URL should say after an old bookmark was opened.
 *
 * The page stays: the server already searched without them, so the result is the same one. Returns the
 * SAME object when there is nothing to remove, so the caller can tell by identity.
 */
export function withoutIgnoredFilters(
  filters: SearchProductsFilters,
  ignored: ProductSearchResult["ignoredFilters"],
): SearchProductsFilters {
  const attributes = Object.entries(filters.attributes ?? {});
  const keptAttributes = attributes.filter(
    ([key]) => !ignored.attributes.includes(key),
  );
  const supplierIds = filters.supplierIds ?? [];
  const keptSuppliers = supplierIds.filter(
    (id) => !ignored.suppliers.includes(id),
  );
  if (
    keptAttributes.length === attributes.length &&
    keptSuppliers.length === supplierIds.length
  ) {
    return filters;
  }
  return normalise({
    ...filters,
    attributes: Object.fromEntries(keptAttributes),
    supplierIds: keptSuppliers.length > 0 ? keptSuppliers : undefined,
  });
}

/** Is anything narrowed besides the text query? */
export function hasFilters(filters: SearchProductsFilters): boolean {
  return (
    filters.categoryId !== undefined ||
    filters.minPriceCents !== undefined ||
    filters.maxPriceCents !== undefined ||
    (filters.supplierIds?.length ?? 0) > 0 ||
    Object.keys(filters.attributes ?? {}).length > 0
  );
}

/** "Poništite sve": every filter goes; the text query and the sort stay. */
export function clearFilters(
  filters: SearchProductsFilters,
): SearchProductsFilters {
  return changeFilters(filters, {
    categoryId: undefined,
    minPriceCents: undefined,
    maxPriceCents: undefined,
    supplierIds: undefined,
    attributes: undefined,
  });
}

/** The no-results action: the text query goes as well. */
export function clearSearch(
  filters: SearchProductsFilters,
): SearchProductsFilters {
  return changeFilters(clearFilters(filters), { q: undefined });
}

/**
 * Where a search from the header's box goes (D7-A4; DESIGN.md → Header search):
 *
 * - ON the catalogue (`pathname` is `cataloguePath`): the state on screen with the new query. Filters and
 *   sort stay, page 1 (changeFilters). The caller navigates there in the catalogue's transition (`go`).
 * - ANYWHERE ELSE: the catalogue with only the query, as a link. Nothing of the page the buyer was on is
 *   carried over (a product page's parameters mean nothing to the catalogue).
 *
 * The text is trimmed; an empty one removes the query.
 */
export function headerSearchTarget({
  pathname,
  filters,
  text,
  cataloguePath = CATALOGUE_HREF,
}: {
  pathname: string;
  /** The catalogue's state as shown (useCatalogueUrl's `filters`); only read on the catalogue. */
  filters: SearchProductsFilters;
  text: string;
  cataloguePath?: string;
}):
  | { onCatalogue: true; filters: SearchProductsFilters }
  | { onCatalogue: false; href: string } {
  const q = text.trim() || undefined;
  if (pathname === cataloguePath) {
    return { onCatalogue: true, filters: changeFilters(filters, { q }) };
  }
  const fresh = changeFilters(readCatalogueQuery(""), { q });
  return { onCatalogue: false, href: catalogueHref(cataloguePath, "", fresh) };
}

export function changePage(
  filters: SearchProductsFilters,
  page: number,
): SearchProductsFilters {
  return { ...filters, page: Math.max(1, page) };
}

// ───────────────────────── sort ─────────────────────────

/** The choices of the sort select: a sort key with its direction. */
export const SORT_OPTIONS = [
  { id: "relevance", sort: "relevance", dir: undefined },
  { id: "newest", sort: "newest", dir: undefined },
  { id: "price_asc", sort: "price", dir: undefined },
  { id: "price_desc", sort: "price", dir: "desc" },
  { id: "name_asc", sort: "name", dir: undefined },
  { id: "name_desc", sort: "name", dir: "desc" },
] as const satisfies readonly {
  id: string;
  sort: SearchSortKey;
  dir: "desc" | undefined;
}[];

export type SortOptionId = (typeof SORT_OPTIONS)[number]["id"];

export function sortOptionOf(filters: SearchProductsFilters): SortOptionId {
  const option = SORT_OPTIONS.find(
    (o) => o.sort === filters.sort && o.dir === filters.dir,
  );
  return option?.id ?? "relevance";
}

/** Another sort starts at page 1. An unknown id changes nothing. */
export function changeSort(
  filters: SearchProductsFilters,
  id: string,
): SearchProductsFilters {
  const option = SORT_OPTIONS.find((o) => o.id === id);
  if (!option) return filters;
  return normalise({
    ...filters,
    sort: option.sort,
    dir: option.dir,
    page: 1,
  });
}
