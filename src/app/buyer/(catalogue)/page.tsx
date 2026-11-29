/**
 * /buyer (D7-A1; matrix: catalogue.search) — the buyer's catalogue.
 *
 * The whole state (query, filters, sort, page) is in the URL. `readCatalogueQuery` turns it into valid
 * filters — what the schema rejects is dropped, so an old or mistyped link still shows a catalogue — and
 * `searchProducts` parses them again and decides what this actor may see (rule 12: the only way the
 * catalogue is searched; it opens its own transaction after the search call, rule 11).
 *
 * A page past the last one (an old link, fewer results now) goes to the last page instead of an empty grid
 * (see "URL CLEANUP" below — the same place will drop filters the server reports as ignored).
 *
 * The filter panel, the chips and their counts are drawn from the result's facets; only the chosen
 * category's path comes from the category tree (matrix: category.view).
 *
 * Until D7-B2b `searchProducts` is a stub that always answers "no products", so this page shows only its
 * empty states; the grid can be seen on /dev/style → "Catalogue".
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

  // URL CLEANUP — the one place where the URL is corrected after the search has answered. Today: a page
  // past the last one. NEXT (D7-B2b): the filters the server ignored as stale — the result will report
  // them in `ignoredFilters`, which is not in the contract yet; remove them from `shown` here.
  let shown = filters;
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
