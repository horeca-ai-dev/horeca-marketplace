/**
 * The buyer's catalogue, drawn from a `ProductSearchResult` and the filters it answers (D7-A1; DESIGN.md →
 * Shopping mode). Used by the route (`/buyer`) and by the sample on /dev/style.
 *
 *   rail         the filter panel, from `lg`; below it the same panel in a bottom sheet ("Filteri")
 *   toolbar      search box · sort · the "Filteri" button (below `lg`)
 *   chips        the active filters, each removable, and "Poništite sve"
 *   summary      "61 proizvod" · the one notice that explains the switched-off add buttons
 *   grid         tiles, 1 / 2 / 3 / 4 columns — skeleton tiles while a change is loading
 *   pagination   only when there is more than one page
 *
 * Two different "nothing" states: the catalogue has no products at all (nothing to do about it), and
 * nothing matches the query or filters (one action: start over).
 *
 * No "use client": a Server Component; the controls and the loading swap are client code inside it.
 */
import { useTranslations } from "next-intl";
import { pageRange } from "@/components/domain/data-table/table-url";
import { EmptyState } from "@/components/domain/empty-state";
import { Button } from "@/components/ui/button";
import { hasFilters } from "@/lib/products/catalogue-url";
import type { CategoryStep } from "@/lib/products/category-path";
import {
  SEARCH_MAX_HITS,
  type ProductSearchResult,
  type SearchProductsFilters,
} from "@/lib/schemas/search";
import { ActiveFilterChips } from "./active-filter-chips";
import {
  CatalogueNavigation,
  CatalogueResults,
  ClearSearchLink,
  ResultAnnouncer,
} from "./catalogue-navigation";
import { CataloguePagination } from "./catalogue-pagination";
import { CatalogueToolbar } from "./catalogue-toolbar";
import { FilterPanel } from "./filter-panel";
import { FilterSheet } from "./filter-sheet";
import { ADD_NOTICE_ID, RAIL, RESULTS_ID, SUMMARY, WITH_RAIL } from "./layout";
import { ProductGrid, ProductGridSkeleton } from "./product-grid";

const RAIL_TITLE_ID = "catalogue-filters-title";

export function CatalogueView({
  result,
  filters,
  categoryPath,
}: {
  result: ProductSearchResult;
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
    <CatalogueNavigation>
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
          />
          <section
            id={RESULTS_ID}
            aria-label={t("results")}
            className="scroll-mt-4"
          >
            {nothing ? null : (
              <div className={SUMMARY}>
                <p>{count}</p>
                <p id={ADD_NOTICE_ID}>{t("addUnavailable")}</p>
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
                        <ClearSearchLink>
                          {t("noResultsAction")}
                        </ClearSearchLink>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <ProductGrid items={result.items} addNoticeId={ADD_NOTICE_ID} />
              )}
            </CatalogueResults>
            <CataloguePagination
              page={result.page}
              pageCount={range.pageCount}
            />
            <ResultAnnouncer text={announcement} />
          </section>
        </div>
      </div>
    </CatalogueNavigation>
  );
}
