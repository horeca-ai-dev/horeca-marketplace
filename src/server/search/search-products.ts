/**
 * `searchProducts(actor, filters)` — the ONLY way the catalogue is searched (CLAUDE.md rule 12), D7-B2b.
 *
 *   1. Postgres, as the actor: the category (unknown / inactive → NotFound), its filterable attributes, the selected
 *      suppliers. Stale filters (an old bookmark) are dropped and reported in `ignoredFilters`; a filter of the wrong
 *      shape is a Validation error.
 *   2. Meilisearch, OUTSIDE any transaction (rule 11): one multi-search — the page of ids with its facets, plus one
 *      query per active filter group that counts that group's facet WITHOUT its own choice (ticking "Supplier A" must
 *      not make "Supplier B" show 0). A query that looks like a code ("GO-1007", `looksLikeSku`) asks for exactly that
 *      SKU first and, only when no SKU is equal, searches again with every word required (MR-D2).
 *   3. Postgres again, as the actor: the cards for those ids, in Meilisearch's order. RLS decides once more, so a hit
 *      that is no longer visible (a change the index has not caught up with yet) is simply left out.
 *
 * Allowed for every logged-in organization (`catalogue.search`); supplier and admin dashboards do not use it.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { MultiSearchQuery, SearchResponse } from "meilisearch";
import {
  searchProductsSchema,
  type AttributeFacet,
  type ProductCard,
  type ProductSearchResult,
  type SearchProductsFilters,
  type SearchProductsInput,
} from "@/lib/schemas/search";
import {
  categories,
  orgProfiles,
  productImages,
  productStock,
  products,
} from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  loadAttributeDefinitions,
  type EffectiveAttribute,
} from "@/server/domain/categories";
import { ancestorsOf } from "@/server/domain/category-tree";
import { NotFound, Validation } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";
import { stockBadgeOf } from "@/server/domain/stock";
import { parseInput } from "@/server/domain/validation";
import { searchClient } from "./client";
import { attributeField, PRODUCTS_INDEX } from "./document";
import {
  filterExpression,
  filterGroups,
  looksLikeSku,
  skuFilter,
  sortExpression,
  type FilterGroup,
  type ResolvedAttributeFilter,
} from "./filters";
import type { SearchOptions } from "./sync";

type CategoryRow = {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  depth: number;
  position: number;
  isActive: boolean;
};

/** Attributes that can be filtered and counted (text attributes cannot). */
type FacetDefinition = EffectiveAttribute & {
  type: "enum" | "boolean" | "number";
};

type Context = {
  categoryRows: CategoryRow[];
  /** Sub-categories to count: of the chosen category, or the roots. */
  children: CategoryRow[];
  facetDefinitions: FacetDefinition[];
  attributeFilters: ResolvedAttributeFilter[];
  /** Selected suppliers that are visible, with their names. */
  selectedSuppliers: Map<string, string>;
  ignored: { attributes: string[]; suppliers: string[] };
};

const byPositionThenName = (a: CategoryRow, b: CategoryRow) =>
  a.position - b.position || a.name.localeCompare(b.name, "sr-Latn-ME");

export async function searchProducts(
  actor: Actor,
  rawFilters: SearchProductsInput = {},
  options: SearchOptions = {},
): Promise<ProductSearchResult> {
  assertCan(actor, "catalogue.search");
  const filters = parseInput(searchProductsSchema, rawFilters);

  // 1. What the filters mean, as this actor sees the database.
  const context = await withTx(actor, (tx) => resolveContext(tx, filters));

  // 2. Meilisearch, outside any transaction.
  const groups = filterGroups({
    categoryId: filters.categoryId,
    minPriceCents: filters.minPriceCents,
    maxPriceCents: filters.maxPriceCents,
    supplierIds: [...context.selectedSuppliers.keys()],
    attributes: context.attributeFilters,
  });
  const indexUid = options.index ?? PRODUCTS_INDEX;
  const attributeFields = context.facetDefinitions.map((d) =>
    attributeField(d.key),
  );

  // One extra count per active group, without its own choice.
  const extra: { group: FilterGroup; facet: string }[] = [];
  if (groups.suppliers)
    extra.push({ group: "suppliers", facet: "supplier_org_id" });
  if (groups.price) extra.push({ group: "price", facet: "price_cents" });
  for (const key of Object.keys(groups.attributes)) {
    extra.push({ group: `attr:${key}`, facet: attributeField(key) });
  }

  // A query that looks like a code: first exactly that SKU, then — when no SKU is equal — every word required.
  const codeLike = looksLikeSku(filters.q);
  const queriesFor = (exactSku: string | undefined): MultiSearchQuery[] => {
    const text = {
      indexUid,
      q: filters.q ?? "",
      ...(codeLike ? { matchingStrategy: "all" as const } : {}),
    };
    const filter = (except?: FilterGroup) => [
      ...filterExpression(groups, except),
      ...(exactSku === undefined ? [] : [skuFilter(exactSku)]),
    ];
    return [
      {
        ...text,
        filter: filter(),
        sort: sortExpression(filters.sort, filters.dir, Boolean(filters.q)),
        page: filters.page,
        hitsPerPage: filters.pageSize,
        attributesToRetrieve: ["id"],
        facets: [
          "category_ancestor_ids",
          "supplier_org_id",
          "price_cents",
          ...attributeFields,
        ],
      },
      ...extra.map(({ group, facet }) => ({
        ...text,
        filter: filter(group),
        limit: 0,
        facets: [facet],
      })),
    ];
  };
  const multiSearch = async (queries: MultiSearchQuery[]) =>
    (
      await searchClient().multiSearch<
        { queries: MultiSearchQuery[] },
        { id: string }
      >({ queries })
    ).results;

  let results = await multiSearch(queriesFor(codeLike ? filters.q : undefined));
  if (codeLike && (results[0]!.totalHits ?? 0) === 0) {
    results = await multiSearch(queriesFor(undefined));
  }
  const main = results[0]!;
  const countsFor = (facet: string): SearchResponse => {
    const i = extra.findIndex((e) => e.facet === facet);
    return i === -1 ? main : results[i + 1]!;
  };

  const ids = main.hits.map((hit) => hit.id);
  const supplierCounts =
    countsFor("supplier_org_id").facetDistribution?.supplier_org_id ?? {};

  // 3. The cards and the suppliers' names from Postgres, as the actor.
  const { cards, supplierNames } = await withTx(actor, (tx) =>
    loadCards(tx, ids, Object.keys(supplierCounts), context.categoryRows),
  );
  for (const [id, name] of context.selectedSuppliers)
    supplierNames.set(id, name);

  const categoryCounts = main.facetDistribution?.category_ancestor_ids ?? {};
  const priceStats = countsFor("price_cents").facetStats?.price_cents;

  const supplierIds = new Set([
    ...Object.keys(supplierCounts),
    ...context.selectedSuppliers.keys(),
  ]);
  const suppliers = [...supplierIds]
    .filter((id) => supplierNames.has(id))
    .map((id) => ({
      id,
      name: supplierNames.get(id)!,
      count: supplierCounts[id] ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "sr-Latn-ME"));

  return {
    items: ids.flatMap((id) => cards.get(id) ?? []),
    total: main.totalHits ?? 0,
    page: filters.page,
    pageSize: filters.pageSize,
    facets: {
      categories: context.children.map((c) => ({
        id: c.id,
        name: c.name,
        count: categoryCounts[c.id] ?? 0,
      })),
      suppliers,
      priceRange: priceStats
        ? { minCents: priceStats.min, maxCents: priceStats.max }
        : null,
      attributes: context.facetDefinitions.flatMap((definition) =>
        attributeFacet(
          definition,
          countsFor(attributeField(definition.key)),
          context.attributeFilters.find((f) => f.key === definition.key),
        ),
      ),
    },
    ignoredFilters: context.ignored,
  };
}

// ───────────────────────── step 1 ─────────────────────────

async function resolveContext(
  tx: Tx,
  filters: SearchProductsFilters,
): Promise<Context> {
  const categoryRows = await tx
    .select({
      id: categories.id,
      parentId: categories.parentId,
      slug: categories.slug,
      name: categories.name,
      depth: categories.depth,
      position: categories.position,
      isActive: categories.isActive,
    })
    .from(categories);

  let children: CategoryRow[];
  let facetDefinitions: FacetDefinition[] = [];
  if (filters.categoryId) {
    const category = categoryRows.find((c) => c.id === filters.categoryId);
    const ancestors = category ? ancestorsOf(categoryRows, category.id) : null;
    if (
      !category ||
      !ancestors ||
      !category.isActive ||
      ancestors.some((a) => !a.isActive)
    ) {
      throw new NotFound();
    }
    children = categoryRows.filter(
      (c) => c.parentId === category.id && c.isActive,
    );
    facetDefinitions = (await loadAttributeDefinitions(tx, category.id)).filter(
      (d): d is FacetDefinition =>
        d.isActive && d.filterable && d.type !== "text",
    );
  } else {
    children = categoryRows.filter((c) => c.parentId === null && c.isActive);
  }
  children.sort(byPositionThenName);

  const ignored = { attributes: [] as string[], suppliers: [] as string[] };

  const attributeFilters: ResolvedAttributeFilter[] = [];
  const fieldErrors: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(filters.attributes ?? {})) {
    const definition = facetDefinitions.find((d) => d.key === key);
    if (!definition) {
      ignored.attributes.push(key);
      continue;
    }
    const resolved = resolveAttributeFilter(definition, value);
    if (resolved) attributeFilters.push(resolved);
    else
      fieldErrors[`attributes.${key}`] = [
        "This filter does not fit the attribute.",
      ];
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new Validation(undefined, fieldErrors);
  }

  const selectedSuppliers = new Map<string, string>();
  const wanted = [...new Set(filters.supplierIds ?? [])];
  if (wanted.length > 0) {
    // RLS lets every organization read approved suppliers' profiles; the conditions say it again.
    const rows = await tx
      .select({ id: orgProfiles.organizationId, name: orgProfiles.legalName })
      .from(orgProfiles)
      .where(
        and(
          inArray(orgProfiles.organizationId, wanted),
          eq(orgProfiles.type, "supplier"),
          eq(orgProfiles.status, "approved"),
        ),
      );
    for (const row of rows) selectedSuppliers.set(row.id, row.name);
    ignored.suppliers = wanted.filter((id) => !selectedSuppliers.has(id));
  }

  return {
    categoryRows,
    children,
    facetDefinitions,
    attributeFilters,
    selectedSuppliers,
    ignored,
  };
}

/** The filter in the attribute's own terms, or `null` when its shape does not fit the attribute's type. */
function resolveAttributeFilter(
  definition: FacetDefinition,
  value: unknown,
): ResolvedAttributeFilter | null {
  const key = definition.key;
  if (definition.type === "enum") {
    const options = new Set((definition.options ?? []).map((o) => o.value));
    if (!Array.isArray(value)) return null;
    const values = [...new Set(value as string[])];
    return values.every((v) => options.has(v))
      ? { key, type: "enum", values }
      : null;
  }
  if (definition.type === "boolean") {
    return typeof value === "boolean" ? { key, type: "boolean", value } : null;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const { min, max } = value as { min?: number; max?: number };
    return { key, type: "number", min, max };
  }
  return null;
}

// ───────────────────────── step 3 ─────────────────────────

async function loadCards(
  tx: Tx,
  ids: readonly string[],
  supplierIds: readonly string[],
  categoryRows: readonly CategoryRow[],
): Promise<{
  cards: Map<string, ProductCard>;
  supplierNames: Map<string, string>;
}> {
  const productRows =
    ids.length === 0
      ? []
      : await tx
          .select()
          .from(products)
          .where(inArray(products.id, [...ids]));

  const wantedSuppliers = [
    ...new Set([...supplierIds, ...productRows.map((p) => p.supplierOrgId)]),
  ];
  const supplierRows =
    wantedSuppliers.length === 0
      ? []
      : await tx
          .select({
            id: orgProfiles.organizationId,
            name: orgProfiles.legalName,
          })
          .from(orgProfiles)
          .where(
            // Said explicitly: since 0009 a buyer also reads a suspended supplier it has a contract with, and the
            // index may still hold that supplier's products for a moment after the suspension.
            and(
              inArray(orgProfiles.organizationId, wantedSuppliers),
              eq(orgProfiles.type, "supplier"),
              eq(orgProfiles.status, "approved"),
            ),
          );
  const supplierNames = new Map(supplierRows.map((s) => [s.id, s.name]));

  const cards = new Map<string, ProductCard>();
  if (productRows.length === 0) return { cards, supplierNames };
  const visibleIds = productRows.map((p) => p.id);

  const stockRows = await tx
    .select({
      productId: productStock.productId,
      status: productStock.status,
      availableQty: productStock.availableQty,
    })
    .from(productStock)
    .where(inArray(productStock.productId, visibleIds));
  const stockOf = new Map(stockRows.map((s) => [s.productId, s]));

  // DISTINCT ON keeps the first row of each product in the ORDER BY: its lowest `ready` position.
  const imageRows = await tx
    .selectDistinctOn([productImages.productId], {
      productId: productImages.productId,
      imageId: productImages.id,
      alt: productImages.alt,
    })
    .from(productImages)
    .where(
      and(
        inArray(productImages.productId, visibleIds),
        eq(productImages.status, "ready"),
      ),
    )
    .orderBy(asc(productImages.productId), asc(productImages.position));
  const imageOf = new Map(imageRows.map((i) => [i.productId, i]));

  const categoryName = new Map(categoryRows.map((c) => [c.id, c.name]));
  for (const p of productRows) {
    const image = imageOf.get(p.id);
    cards.set(p.id, {
      id: p.id,
      supplierOrgId: p.supplierOrgId,
      supplierName: supplierNames.get(p.supplierOrgId) ?? "",
      categoryId: p.categoryId,
      categoryName: categoryName.get(p.categoryId) ?? "",
      sku: p.sku,
      name: p.name,
      brand: p.brand,
      unit: p.unit,
      basePriceCents: p.basePriceCents,
      vatRateBps: p.vatRateBps,
      minOrderQty: p.minOrderQty,
      orderStep: p.orderStep,
      stock: stockBadgeOf(stockOf.get(p.id)),
      mainImage: image ? { imageId: image.imageId, alt: image.alt } : null,
    });
  }
  return { cards, supplierNames };
}

// ───────────────────────── facets ─────────────────────────

function attributeFacet(
  definition: FacetDefinition,
  counts: SearchResponse,
  selected: ResolvedAttributeFilter | undefined,
): AttributeFacet[] {
  const field = attributeField(definition.key);
  const distribution = counts.facetDistribution?.[field] ?? {};
  const base = { key: definition.key, label: definition.label };

  if (definition.type === "enum") {
    const chosen = new Set(selected?.type === "enum" ? selected.values : []);
    const values = (definition.options ?? [])
      .map((option) => ({
        value: option.value,
        label: option.label,
        count: distribution[option.value] ?? 0,
      }))
      // Options with results, and the chosen ones even at 0 (their checkbox stays ticked).
      .filter((v) => v.count > 0 || chosen.has(v.value));
    return [{ ...base, type: "enum", unit: definition.unit, values }];
  }
  if (definition.type === "boolean") {
    return [
      {
        ...base,
        type: "boolean",
        trueCount: distribution.true ?? 0,
        falseCount: distribution.false ?? 0,
      },
    ];
  }
  // Always returned (its range input must not disappear while a range is typed in); no values → null bounds.
  const stats = counts.facetStats?.[field];
  return [
    {
      ...base,
      type: "number",
      unit: definition.unit,
      min: stats?.min ?? null,
      max: stats?.max ?? null,
    },
  ];
}
