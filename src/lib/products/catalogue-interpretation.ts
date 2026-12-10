/**
 * The AI interpretation of a search sentence in the catalogue's URL, and its chips (stretch S4, D18-A1; the
 * contract is `src/lib/schemas/ai-search.ts`).
 *
 * Two parameters that the catalogue does NOT own (so `catalogueHref` carries them through every filter, sort and
 * page change):
 *
 *   ?q=<sentence>&nl=<requestId>                          asked, not applied yet: the plain search, the page polls
 *   ?q=<rest>&categoryId=…&nl=<requestId>&nlq=<sentence>  applied: the filters are ordinary URL filters
 *
 * `nlq` says "already applied" and keeps the sentence for "Pretražite bez tumačenja". Which chips count as
 * interpreted is DERIVED on every render: a filter whose value still equals the interpretation's. A filter changed
 * by hand leaves the group by itself; nothing else is stored.
 *
 * Pure functions; the page (`/kupac`) decides with `nextInterpretationStep` and redirects, `searchProducts` checks
 * the filters again like any URL.
 */
import { z } from "zod";
import {
  AI_SEARCH_QUERY_MAX,
  AI_SEARCH_QUERY_MIN,
  type InterpretedFilters,
  type SearchInterpretationView,
} from "@/lib/schemas/ai-search";
import {
  searchProductsSchema,
  type SearchProductsFilters,
} from "@/lib/schemas/search";
import type { FilterChip } from "./catalogue-chips";
import { changeFilters, hasFilters, type FilterChange } from "./catalogue-url";

export const INTERPRETATION_PARAMS = {
  /** The id of the `ai_requests` row. */
  requestId: "nl",
  /** The sentence the buyer typed; present once the interpretation is applied. */
  query: "nlq",
} as const;

const uuid = z.uuid();

/**
 * Is this text worth an interpretation? Sentences, not keywords: at least three words, or two when one has a digit
 * ("frižider 300l"). A text equal to the query already on screen is not asked again. Keeps one-word searches off the
 * organization's hourly limit.
 */
export function qualifiesForInterpretation(
  text: string,
  currentQuery?: string,
): boolean {
  const query = text.trim();
  if (query.length < AI_SEARCH_QUERY_MIN || query.length > AI_SEARCH_QUERY_MAX)
    return false;
  if (query === (currentQuery ?? "").trim()) return false;
  const words = query.split(/\s+/);
  return words.length >= 3 || (words.length === 2 && /\d/.test(query));
}

export type InterpretationMarker = {
  requestId: string;
  /** The sentence, once applied; null while the page still waits for the interpretation. */
  appliedFrom: string | null;
};

/** Does the URL carry any of the two parameters (valid or not)? */
export function hasInterpretationParams(
  query: URLSearchParams | string,
): boolean {
  const params = new URLSearchParams(query);
  return (
    params.has(INTERPRETATION_PARAMS.requestId) ||
    params.has(INTERPRETATION_PARAMS.query)
  );
}

/** The URL's marker; null when there is none or the id is not a uuid. An unusable `nlq` reads as "not applied". */
export function readInterpretationMarker(
  query: URLSearchParams | string,
): InterpretationMarker | null {
  const params = new URLSearchParams(query);
  const requestId = params.get(INTERPRETATION_PARAMS.requestId);
  if (requestId === null || !uuid.safeParse(requestId).success) return null;
  const sentence = params.get(INTERPRETATION_PARAMS.query)?.trim() ?? "";
  const usable = sentence.length > 0 && sentence.length <= AI_SEARCH_QUERY_MAX;
  return { requestId, appliedFrom: usable ? sentence : null };
}

/** `href` (a path with an optional query) with the marker set, or — `null` — with both parameters removed. */
export function withInterpretation(
  href: string,
  marker: { requestId: string; appliedFrom?: string | null } | null,
): string {
  const at = href.indexOf("?");
  const pathname = at === -1 ? href : href.slice(0, at);
  const params = new URLSearchParams(at === -1 ? "" : href.slice(at + 1));
  params.delete(INTERPRETATION_PARAMS.requestId);
  params.delete(INTERPRETATION_PARAMS.query);
  if (marker) {
    params.set(INTERPRETATION_PARAMS.requestId, marker.requestId);
    if (marker.appliedFrom) {
      params.set(INTERPRETATION_PARAMS.query, marker.appliedFrom);
    }
  }
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

/**
 * The catalogue state after the interpretation is applied on top of `filters`: the query becomes the
 * interpretation's (what its filters do not cover — none when it left the query out), each filter it names
 * replaces the one on screen, the others and the sort stay, page 1 (the header search's rule: a search keeps the
 * filters). A price it names replaces both ends, so the range cannot contradict itself.
 *
 * `null` when there is nothing to apply: no filter at all (dropping the query then would show the whole
 * catalogue), or a result the catalogue's schema rejects.
 */
export function applyInterpretation(
  filters: SearchProductsFilters,
  interpreted: InterpretedFilters,
): SearchProductsFilters | null {
  const change: FilterChange = { q: interpreted.q };
  if (interpreted.categoryId !== undefined) {
    change.categoryId = interpreted.categoryId;
  }
  if (interpreted.attributes !== undefined) {
    change.attributes = interpreted.attributes;
  }
  if (
    interpreted.minPriceCents !== undefined ||
    interpreted.maxPriceCents !== undefined
  ) {
    change.minPriceCents = interpreted.minPriceCents;
    change.maxPriceCents = interpreted.maxPriceCents;
  }
  if (interpreted.supplierIds?.length) {
    change.supplierIds = interpreted.supplierIds;
  }
  if (Object.keys(change).length === 1) return null; // only `q`
  const next = changeFilters(filters, change);
  return searchProductsSchema.safeParse(next).success ? next : null;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The ids (`activeFilterChips`' ids) of the chips whose filter still has the interpretation's value. The test
 * runs them against `activeFilterChips`, so the two id formats cannot drift apart.
 */
export function interpretedChipIds(
  filters: SearchProductsFilters,
  interpreted: InterpretedFilters,
): Set<string> {
  const ids = new Set<string>();
  if (
    interpreted.categoryId !== undefined &&
    filters.categoryId === interpreted.categoryId
  ) {
    ids.add("category");
  }
  if (
    (interpreted.minPriceCents !== undefined ||
      interpreted.maxPriceCents !== undefined) &&
    filters.minPriceCents === interpreted.minPriceCents &&
    filters.maxPriceCents === interpreted.maxPriceCents
  ) {
    ids.add("price");
  }
  for (const id of filters.supplierIds ?? []) {
    if (interpreted.supplierIds?.includes(id)) ids.add(`supplier:${id}`);
  }
  // Attribute filters belong to their category: under another category the same key is another filter.
  if (ids.has("category")) {
    for (const [key, filter] of Object.entries(filters.attributes ?? {})) {
      const read = interpreted.attributes?.[key];
      if (read === undefined) continue;
      if (Array.isArray(filter)) {
        if (!Array.isArray(read)) continue;
        for (const value of filter) {
          if (read.includes(value)) ids.add(`attr:${key}:${value}`);
        }
      } else if (!Array.isArray(read) && same(filter, read)) {
        ids.add(`attr:${key}`);
      }
    }
  }
  return ids;
}

/** The chips in two groups, each in its original order. */
export function splitInterpretedChips(
  chips: FilterChip[],
  filters: SearchProductsFilters,
  interpreted: InterpretedFilters | null,
): { interpreted: FilterChip[]; other: FilterChip[] } {
  if (!interpreted) return { interpreted: [], other: chips };
  const ids = interpretedChipIds(filters, interpreted);
  return {
    interpreted: chips.filter((chip) => ids.has(chip.id)),
    other: chips.filter((chip) => !ids.has(chip.id)),
  };
}

/**
 * "Pretražite bez tumačenja": the sentence as a plain text search, without the filters that still have the
 * interpretation's value. Filters set by hand stay — except attribute filters when the interpreted category goes
 * (they belong to it, as everywhere in the catalogue).
 */
export function withoutInterpretation(
  filters: SearchProductsFilters,
  interpreted: InterpretedFilters,
  sentence: string,
): SearchProductsFilters {
  const ids = interpretedChipIds(filters, interpreted);
  const change: FilterChange = { q: sentence };
  if (ids.has("price")) {
    change.minPriceCents = undefined;
    change.maxPriceCents = undefined;
  }
  const suppliers = filters.supplierIds ?? [];
  const keptSuppliers = suppliers.filter((id) => !ids.has(`supplier:${id}`));
  if (keptSuppliers.length !== suppliers.length) {
    change.supplierIds = keptSuppliers;
  }
  if (ids.has("category")) {
    change.categoryId = undefined;
  } else if (filters.attributes) {
    // Unreachable today (interpreted attributes need the interpreted category), kept for symmetry.
    change.attributes = filters.attributes;
  }
  return changeFilters(filters, change);
}

/** What the catalogue draws: the pending note, or the interpreted group of chips. */
export type CatalogueInterpretation =
  | { status: "pending" }
  | { status: "ready"; filters: InterpretedFilters; sentence: string };

/** What the page does with the URL's marker and the interpretation it read (`view`: null = none / not readable). */
export type InterpretationStep =
  | { kind: "none" }
  /** Redirect to the same catalogue state without the two parameters: the plain search, no message. */
  | { kind: "strip" }
  | { kind: "pending" }
  /** Redirect to `filters` with `nlq` = `sentence`. */
  | { kind: "apply"; filters: SearchProductsFilters; sentence: string }
  | { kind: "show"; interpreted: InterpretedFilters; sentence: string };

export function nextInterpretationStep({
  query,
  filters,
  view,
}: {
  query: URLSearchParams | string;
  /** The catalogue state the URL holds. */
  filters: SearchProductsFilters;
  view: SearchInterpretationView | null;
}): InterpretationStep {
  if (!hasInterpretationParams(query)) return { kind: "none" };
  const marker = readInterpretationMarker(query);
  if (!marker || !view || view.requestId !== marker.requestId) {
    return { kind: "strip" };
  }
  const applied = marker.appliedFrom !== null;
  if (view.status === "pending") {
    return applied ? { kind: "strip" } : { kind: "pending" };
  }
  if (view.status !== "ready" || !view.filters) return { kind: "strip" };
  if (applied) {
    // Nothing of it left on screen (every chip removed, or it never had a filter): a plain catalogue URL again.
    return hasFilters(filters) &&
      interpretedChipIds(filters, view.filters).size > 0
      ? {
          kind: "show",
          interpreted: view.filters,
          sentence: marker.appliedFrom!,
        }
      : { kind: "strip" };
  }
  // The buyer removed the query while waiting: they moved on, the sentence is not what is searched any more.
  if (!filters.q) return { kind: "strip" };
  const next = applyInterpretation(filters, view.filters);
  return next
    ? { kind: "apply", filters: next, sentence: filters.q }
    : { kind: "strip" };
}
