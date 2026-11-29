/**
 * `searchProducts(actor, filters)` — the ONLY way the catalogue is searched (CLAUDE.md rule 12).
 *
 * D7-B2a: the final signature with a STUB body (an empty result), so the catalogue screen (D7-A1) can be written now.
 * The real search arrives with D7-B1 (the index and its sync) and D7-B2b: Meilisearch finds the ids, then the products
 * are re-read from Postgres as the actor, so what a buyer sees is still decided by RLS.
 *
 * No `tx` parameter on purpose: the Meilisearch call must happen OUTSIDE a transaction (rule 11); the function opens
 * its own `withTx(actor)` afterwards for the Postgres read. Call it straight from a Server Component or an action.
 * Allowed for every logged-in organization (matrix: `catalogue.search`); supplier and admin dashboards do not use it.
 */
import {
  searchProductsSchema,
  type ProductSearchResult,
  type SearchProductsInput,
} from "@/lib/schemas/search";
import type { Actor } from "@/server/domain/actor";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";

export async function searchProducts(
  actor: Actor,
  rawFilters: SearchProductsInput = {},
): Promise<ProductSearchResult> {
  assertCan(actor, "catalogue.search");
  const filters = parseInput(searchProductsSchema, rawFilters);
  return {
    items: [],
    total: 0,
    page: filters.page,
    pageSize: filters.pageSize,
    facets: { categories: [], suppliers: [], priceRange: null, attributes: [] },
  };
}
