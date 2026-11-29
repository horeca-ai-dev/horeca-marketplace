/**
 * The buyer's catalogue, drawn from a `ProductSearchResult` and the filters it answers (D7-A1; DESIGN.md →
 * Shopping mode). Used by the route (`/buyer`) and by the sample on /dev/style.
 *
 *   toolbar      search box · sort
 *   summary      "61 proizvod" · the one notice that explains the switched-off add buttons
 *   grid         tiles, 1 / 2 / 3 / 4 columns — skeleton tiles while a change is loading
 *   pagination   only when there is more than one page
 *
 * Two different "nothing" states: the catalogue has no products at all (nothing to do about it), and
 * nothing matches the query or filters (one action: start over).
 *
 * The filter rail / bottom sheet and the active-filter chips arrive with the second part of D7-A1.
 *
 * No "use client": a Server Component; the controls and the loading swap are client code inside it.
 */
import { useTranslations } from "next-intl";
import { pageRange } from "@/components/domain/data-table/table-url";
import { EmptyState } from "@/components/domain/empty-state";
import { Button } from "@/components/ui/button";
import { hasFilters } from "@/lib/products/catalogue-url";
import {
  SEARCH_MAX_HITS,
  type ProductSearchResult,
  type SearchProductsFilters,
} from "@/lib/schemas/search";
import {
  CatalogueNavigation,
  CatalogueResults,
  ClearSearchLink,
  ResultAnnouncer,
} from "./catalogue-navigation";
import { CataloguePagination } from "./catalogue-pagination";
import { CatalogueToolbar } from "./catalogue-toolbar";
import { ADD_NOTICE_ID, RESULTS_ID, SUMMARY } from "./layout";
import { ProductGrid, ProductGridSkeleton } from "./product-grid";

export function CatalogueView({
  result,
  filters,
}: {
  result: ProductSearchResult;
  /** The filters the result answers — decides between "empty catalogue" and "nothing matches". */
  filters: SearchProductsFilters;
}) {
  const t = useTranslations("catalogue.list");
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
      <CatalogueToolbar />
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
                    <ClearSearchLink>{t("noResultsAction")}</ClearSearchLink>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ProductGrid items={result.items} addNoticeId={ADD_NOTICE_ID} />
          )}
        </CatalogueResults>
        <CataloguePagination page={result.page} pageCount={range.pageCount} />
        <ResultAnnouncer text={announcement} />
      </section>
    </CatalogueNavigation>
  );
}
