/**
 * The buyer's catalogue, drawn from a `ProductSearchResult` and the filters it answers (D7-A1; DESIGN.md →
 * Shopping mode). Used by the route (`/kupac`) and by the sample on /dev/style.
 *
 *   rail         the filter panel, from `lg`; below it the same panel in a bottom sheet ("Filteri")
 *   toolbar      sort · the "Filteri" button (below `lg`); the search box is in the buyer header (D7-A4)
 *   chips        the active filters, each removable, and "Poništite sve"; the ones an AI interpretation of
 *                the search set come first, under "Protumačeno iz Vaše pretrage" (stretch S4, D18-A1)
 *   compare      the compare selection in one line, always there (stretch S2, S2-A1)
 *   summary      "61 proizvod" · "Tumačimo Vašu pretragu…" while an interpretation is pending
 *   grid         tiles, 1 / 2 / 3 / 4 columns — skeleton tiles while a change is loading
 *   pagination   only when there is more than one page
 *
 * Two different "nothing" states: the catalogue has no products at all (nothing to do about it), and
 * nothing matches the query or filters (one action: start over).
 *
 * No "use client": a Server Component; the controls and the loading swap are client code inside it. It
 * must sit inside <CatalogueNavigation>: the buyer layout provides it (so the header's search box shares
 * the transition with the grid), /dev/style wraps its sample in its own.
 */
import { useTranslations } from "next-intl";
import { pageRange } from "@/components/domain/data-table/table-url";
import { CompareStatus } from "@/components/domain/compare/compare-status";
import { EmptyState } from "@/components/domain/empty-state";
import { Button } from "@/components/ui/button";
import type { CatalogueInterpretation } from "@/lib/products/catalogue-interpretation";
import { hasFilters } from "@/lib/products/catalogue-url";
import type { CategoryStep } from "@/lib/products/category-path";
import {
  SEARCH_MAX_HITS,
  type ProductSearchResult,
  type SearchProductsFilters,
} from "@/lib/schemas/search";
import { ActiveFilterChips } from "./active-filter-chips";
import {
  CatalogueResults,
  ClearSearchLink,
  ResultAnnouncer,
} from "./catalogue-navigation";
import { CataloguePagination } from "./catalogue-pagination";
import { CatalogueToolbar } from "./catalogue-toolbar";
import { FilterPanel } from "./filter-panel";
import { FilterSheet } from "./filter-sheet";
import { InterpretationPending } from "./interpretation-pending";
import { RAIL, RESULTS_ID, SUMMARY, WITH_RAIL } from "./layout";
import { ProductGrid, ProductGridSkeleton } from "./product-grid";

const RAIL_TITLE_ID = "catalogue-filters-title";
const RESULTS_TITLE_ID = "catalogue-results-title";

export function CatalogueView({
  result,
  filters,
  categoryPath,
  interpretation = null,
}: {
  result: ProductSearchResult;
  /** The AI interpretation of the search, pending or applied; null without one (and always while AI is off). */
  interpretation?: CatalogueInterpretation | null;
  /** From the root down to the chosen category; empty when none is chosen (or it is not known). */
  categoryPath: CategoryStep[];
  /** The filters the result answers — decides between "empty catalogue" and "nothing matches". */
  filters: SearchProductsFilters;
}) {
  const t = useTranslations("catalogue.list");
  const tFilters = useTranslations("catalogue.filters");
  const panel = (
    <FilterPanel facets={result.facets} categoryPath={categoryPath} />
  );
  const range = pageRange(result.page, result.pageSize, result.total);
  const narrowed = Boolean(filters.q) || hasFilters(filters);
  const nothing = result.total === 0;
  const interpreting = interpretation?.status === "pending";

  // Meilisearch pages through the first SEARCH_MAX_HITS only; `total` stops there.
  const count =
    result.total >= SEARCH_MAX_HITS
      ? t("countCapped", { max: SEARCH_MAX_HITS })
      : t("count", { count: result.total });
  const emptyMessage = narrowed ? t("noResults") : t("empty");
  const announcement = nothing
    ? emptyMessage
    : t("announce", { count: result.total, from: range.from, to: range.to });

  return (
    <div className={WITH_RAIL}>
      <aside aria-labelledby={RAIL_TITLE_ID} className={RAIL}>
        <h2 id={RAIL_TITLE_ID} className="sr-only">
          {tFilters("title")}
        </h2>
        {panel}
      </aside>
      <div className="min-w-0">
        <CatalogueToolbar>
          <FilterSheet facets={result.facets} total={result.total}>
            {panel}
          </FilterSheet>
        </CatalogueToolbar>
        <ActiveFilterChips
          facets={result.facets}
          categoryName={categoryPath.at(-1)?.name ?? null}
          interpretation={
            interpretation?.status === "ready" ? interpretation : null
          }
        />
        <section
          id={RESULTS_ID}
          aria-labelledby={RESULTS_TITLE_ID}
          // A focus target after „clear search" removed itself (ClearSearchLink).
          tabIndex={-1}
          className="scroll-mt-4"
        >
          {/* The tiles' names are h3: without this heading a phone (no filter rail) goes h1 → h3. */}
          <h2 id={RESULTS_TITLE_ID} className="sr-only">
            {t("results")}
          </h2>
          <CompareStatus className="mb-4" />
          {nothing && !interpreting ? null : (
            <div className={SUMMARY}>
              {nothing ? null : <p>{count}</p>}
              {interpreting ? <InterpretationPending /> : null}
            </div>
          )}
          <CatalogueResults
            skeleton={<ProductGridSkeleton count={result.items.length} />}
          >
            {nothing ? (
              <EmptyState
                message={emptyMessage}
                action={
                  narrowed ? (
                    <Button asChild>
                      <ClearSearchLink>{t("noResultsAction")}</ClearSearchLink>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <ProductGrid items={result.items} />
            )}
          </CatalogueResults>
          <CataloguePagination page={result.page} pageCount={range.pageCount} />
          <ResultAnnouncer text={announcement} />
        </section>
      </div>
    </div>
  );
}
