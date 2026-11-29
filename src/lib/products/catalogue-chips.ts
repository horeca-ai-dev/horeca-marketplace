/**
 * The active filters of the catalogue as removable chips (D7-A1; DESIGN.md → Shopping mode → Filters).
 *
 * Pure: filters + the result's facets → one chip per removable thing, each with the filters that remain
 * when it is removed (`without`). The component turns them into text and links.
 *
 * Names come from the FACETS and nowhere else: the server always returns a selected supplier or enum
 * option in its facet (with count 0 if nothing matches). A name that is still missing — a
 * category that is not in the tree, facets that do not match the URL — is `null`, and the component shows its one fallback word.
 *
 * The text query is not a chip (the search box shows it), and neither is the sort.
 */
import type {
  AttributeFacet,
  SearchFacets,
  SearchProductsFilters,
} from "@/lib/schemas/search";
import { changeFilters } from "./catalogue-url";

type Removable = {
  /** Stable within one list: a React key. */
  id: string;
  /** The filters without this chip. */
  without: SearchProductsFilters;
};

export type FilterChip = Removable &
  (
    | { kind: "category"; name: string | null }
    | { kind: "price"; minCents?: number; maxCents?: number }
    | { kind: "supplier"; name: string | null }
    | { kind: "enum"; label: string | null; value: string | null }
    | { kind: "boolean"; label: string | null; value: boolean }
    | {
        kind: "range";
        label: string | null;
        unit: string | null;
        min?: number;
        max?: number;
      }
  );

/** The attribute filters without one key, or `undefined` when none is left. */
function attributesWithout(
  attributes: NonNullable<SearchProductsFilters["attributes"]>,
  key: string,
) {
  const rest = Object.fromEntries(
    Object.entries(attributes).filter(([k]) => k !== key),
  );
  return Object.keys(rest).length > 0 ? rest : undefined;
}

export function activeFilterChips(
  filters: SearchProductsFilters,
  facets: SearchFacets,
  /** The chosen category's name (the last step of its path); null when it is not known. */
  categoryName: string | null,
): FilterChip[] {
  const chips: FilterChip[] = [];
  const without = (change: Parameters<typeof changeFilters>[1]) =>
    changeFilters(filters, change);

  if (filters.categoryId !== undefined) {
    chips.push({
      id: "category",
      kind: "category",
      name: categoryName,
      // Removing the category also removes its attribute filters (changeFilters).
      without: without({ categoryId: undefined }),
    });
  }

  if (
    filters.minPriceCents !== undefined ||
    filters.maxPriceCents !== undefined
  ) {
    chips.push({
      id: "price",
      kind: "price",
      minCents: filters.minPriceCents,
      maxCents: filters.maxPriceCents,
      without: without({ minPriceCents: undefined, maxPriceCents: undefined }),
    });
  }

  const supplierIds = filters.supplierIds ?? [];
  for (const supplierId of supplierIds) {
    chips.push({
      id: `supplier:${supplierId}`,
      kind: "supplier",
      name: facets.suppliers.find((s) => s.id === supplierId)?.name ?? null,
      without: without({
        supplierIds: supplierIds.filter((id) => id !== supplierId),
      }),
    });
  }

  const attributes = filters.attributes ?? {};
  const facetOf = new Map<string, AttributeFacet>(
    facets.attributes.map((facet) => [facet.key, facet]),
  );
  for (const key of Object.keys(attributes).sort()) {
    const filter = attributes[key]!;
    const facet = facetOf.get(key);
    const label = facet?.label ?? null;
    const removed = without({ attributes: attributesWithout(attributes, key) });

    if (typeof filter === "boolean") {
      chips.push({
        id: `attr:${key}`,
        kind: "boolean",
        label,
        value: filter,
        without: removed,
      });
    } else if (Array.isArray(filter)) {
      const options = facet?.type === "enum" ? facet.values : [];
      for (const value of filter) {
        const rest = filter.filter((v) => v !== value);
        chips.push({
          id: `attr:${key}:${value}`,
          kind: "enum",
          label,
          value: options.find((o) => o.value === value)?.label ?? null,
          without:
            rest.length > 0
              ? without({ attributes: { ...attributes, [key]: rest } })
              : removed,
        });
      }
    } else {
      chips.push({
        id: `attr:${key}`,
        kind: "range",
        label,
        unit: facet?.type === "number" ? facet.unit : null,
        min: filter.min,
        max: filter.max,
        without: removed,
      });
    }
  }

  return chips;
}
