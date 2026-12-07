/**
 * Meilisearch filter and sort expressions for `searchProducts` — pure, no database, no network.
 *
 * Filters are kept in GROUPS (category, price, suppliers, one per attribute) because a facet's counts are computed
 * without its own group (agreed with D7-A1 on 29.11): ticking "Supplier A" must not make "Supplier B" show 0.
 * Every string value is quoted and escaped; only validated values reach here (ids, option values from the definitions).
 */
import type { SearchSortKey } from "@/lib/schemas/search";
import { attributeField } from "./document";

export type ResolvedAttributeFilter =
  | { key: string; type: "enum"; values: string[] }
  | { key: string; type: "boolean"; value: boolean }
  | { key: string; type: "number"; min?: number; max?: number };

export type FilterGroups = {
  category?: string;
  price?: string;
  suppliers?: string;
  /** attribute key → expression */
  attributes: Record<string, string>;
};

/** A group name for `filterExpression(…, except)`. */
export type FilterGroup = "price" | "suppliers" | `attr:${string}`;

/** A Meilisearch string literal: double quotes, `\` and `"` escaped. */
export function quote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function range(field: string, min?: number, max?: number): string {
  const parts: string[] = [];
  if (min !== undefined) parts.push(`${field} >= ${min}`);
  if (max !== undefined) parts.push(`${field} <= ${max}`);
  return parts.join(" AND ");
}

export function filterGroups(input: {
  categoryId?: string;
  minPriceCents?: number;
  maxPriceCents?: number;
  supplierIds: readonly string[];
  attributes: readonly ResolvedAttributeFilter[];
}): FilterGroups {
  const groups: FilterGroups = { attributes: {} };
  if (input.categoryId) {
    // An array field matches when ANY element equals: "this category or anything below it".
    groups.category = `category_ancestor_ids = ${quote(input.categoryId)}`;
  }
  if (input.minPriceCents !== undefined || input.maxPriceCents !== undefined) {
    groups.price = range(
      "price_cents",
      input.minPriceCents,
      input.maxPriceCents,
    );
  }
  if (input.supplierIds.length > 0) {
    groups.suppliers = `supplier_org_id IN [${input.supplierIds.map(quote).join(", ")}]`;
  }
  for (const filter of input.attributes) {
    const field = attributeField(filter.key);
    if (filter.type === "enum") {
      groups.attributes[filter.key] =
        `${field} IN [${filter.values.map(quote).join(", ")}]`;
    } else if (filter.type === "boolean") {
      groups.attributes[filter.key] = `${field} = ${filter.value}`;
    } else {
      groups.attributes[filter.key] = range(field, filter.min, filter.max);
    }
  }
  return groups;
}

/** The groups as a Meilisearch filter (an array = AND), optionally without one group. */
export function filterExpression(
  groups: FilterGroups,
  except?: FilterGroup,
): string[] {
  const parts: string[] = [];
  if (groups.category) parts.push(groups.category);
  if (groups.price && except !== "price") parts.push(groups.price);
  if (groups.suppliers && except !== "suppliers") parts.push(groups.suppliers);
  for (const [key, expression] of Object.entries(groups.attributes)) {
    if (except !== `attr:${key}`) parts.push(expression);
  }
  return parts;
}

/**
 * Does the search text look like a product code — a SKU's characters only (letters, digits, `. _ - /`, no spaces),
 * with at least one letter AND one digit: "GO-1007", "rf150". Digits alone (a GTIN, a size) and words are searched
 * as text. Such a query is first tried as an exact SKU (`skuFilter`), then with every word required (MR-D2): Meilisearch
 * splits "GO-1007" into "GO" and "1007" and, by default, drops the last words until something matches — so "GO-1007"
 * found every "GO-" product.
 */
export function looksLikeSku(q: string | undefined): q is string {
  return (
    q !== undefined &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/.test(q) &&
    /[A-Za-z]/.test(q) &&
    /[0-9]/.test(q)
  );
}

/** Exactly this SKU (Meilisearch compares filter strings case-insensitively: "go-1007" finds "GO-1007"). */
export function skuFilter(sku: string): string {
  return `sku = ${quote(sku)}`;
}

/**
 * The Meilisearch `sort`. `undefined` = rank by relevance to the query; without a query relevance means nothing, so it
 * falls back to newest first. `dir` is ascending when left out, except for `newest` (descending).
 */
export function sortExpression(
  sort: SearchSortKey,
  dir: "asc" | "desc" | undefined,
  hasQuery: boolean,
): string[] | undefined {
  switch (sort) {
    case "relevance":
      return hasQuery ? undefined : ["created_at:desc"];
    case "price":
      return [`price_cents:${dir ?? "asc"}`];
    case "name":
      return [`name:${dir ?? "asc"}`];
    case "newest":
      return [`created_at:${dir ?? "desc"}`];
  }
}
