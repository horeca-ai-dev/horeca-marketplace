/**
 * /buyer (D7-A1; matrix: catalogue.search) — the buyer's catalogue.
 *
 * The whole state (query, filters, sort, page) is in the URL. `readCatalogueQuery` turns it into valid
 * filters — what the schema rejects is dropped, so an old or mistyped link still shows a catalogue — and
 * `searchProducts` parses them again and decides what this actor may see (rule 12: the only way the
 * catalogue is searched; it opens its own transaction after the search call, rule 11).
 *
 * After the search the URL is corrected once if needed ("URL CLEANUP" below): filters the server ignored as
 * stale are removed, and a page past the last one (an old link, fewer results now) becomes the last page.
 *
 * The filter panel, the chips and their counts are drawn from the result's facets; only the chosen
 * category's path comes from the category tree (matrix: category.view).
 *
 * The same components with invented data, in every state: /dev/style → "Catalogue".
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CatalogueView } from "@/components/domain/catalogue/catalogue-view";
import { pageRange } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import {
  catalogueHref,
  changePage,
  readCatalogueQuery,
  toUrlSearchParams,
  withoutIgnoredFilters,
} from "@/lib/products/catalogue-url";
import { categoryPathOf } from "@/lib/products/category-path";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listCategoryTree } from "@/server/domain/categories";
import { loadPage } from "@/server/http/load-page";
import { searchProducts } from "@/server/search/search-products";

export default async function CataloguePage({
  searchParams,
}: PageProps<"/buyer">) {
  const { actor } = await requireArea("/buyer");
  const query = toUrlSearchParams(await searchParams);
  const filters = readCatalogueQuery(query);

  // The category tree is read only when a category is chosen: for its path (the panel's steps, the chip).
  const loaded = await loadPage(() =>
    Promise.all([
      searchProducts(actor, filters),
      filters.categoryId === undefined
        ? []
        : withTx(actor, (tx) => listCategoryTree(tx, actor)),
    ]),
  );
  if (!loaded.ok) return <ForbiddenPage area="buyer" />;
  const [result, tree] = loaded.data;

  // URL CLEANUP — the one place where the URL is corrected after the search has answered:
  //   - filters the server ignored as stale (an old bookmark: an attribute that is no longer filterable in
  //     this category, a supplier that is no longer visible) leave the URL, and with it the chips;
  //   - a page past the last one becomes the last page.
  // Both end in one redirect to the corrected URL, which then answers without anything to correct.
  let shown = withoutIgnoredFilters(filters, result.ignoredFilters);
  const { pageCount } = pageRange(result.page, result.pageSize, result.total);
  if (result.total > 0 && shown.page > pageCount) {
    shown = changePage(shown, pageCount);
  }
  if (shown !== filters) {
    redirect(catalogueHref(CATALOGUE_HREF, query, shown));
  }

  const t = await getTranslations("catalogue.list");
  return (
    <>
      <PageHeader title={t("title")} />
      <CatalogueView
        result={result}
        filters={filters}
        categoryPath={
          filters.categoryId === undefined
            ? []
            : categoryPathOf(tree, filters.categoryId)
        }
      />
    </>
  );
}
