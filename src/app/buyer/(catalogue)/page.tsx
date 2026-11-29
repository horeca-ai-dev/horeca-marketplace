/**
 * /buyer (D7-A1; matrix: catalogue.search) — the buyer's catalogue.
 *
 * The whole state (query, filters, sort, page) is in the URL. `readCatalogueQuery` turns it into valid
 * filters — what the schema rejects is dropped, so an old or mistyped link still shows a catalogue — and
 * `searchProducts` parses them again and decides what this actor may see (rule 12: the only way the
 * catalogue is searched; it opens its own transaction after the search call, rule 11).
 *
 * A page past the last one (an old link, fewer results now) goes to the last page instead of an empty grid.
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
import { requireArea } from "@/server/auth/guard";
import { loadPage } from "@/server/http/load-page";
import { searchProducts } from "@/server/search/search-products";

export default async function CataloguePage({
  searchParams,
}: PageProps<"/buyer">) {
  const { actor } = await requireArea("/buyer");
  const query = toUrlSearchParams(await searchParams);
  const filters = readCatalogueQuery(query);

  const loaded = await loadPage(() => searchProducts(actor, filters));
  if (!loaded.ok) return <ForbiddenPage area="buyer" />;
  const result = loaded.data;

  const { pageCount } = pageRange(result.page, result.pageSize, result.total);
  if (result.total > 0 && filters.page > pageCount) {
    redirect(
      catalogueHref(CATALOGUE_HREF, query, changePage(filters, pageCount)),
    );
  }

  const t = await getTranslations("catalogue.list");
  return (
    <>
      <PageHeader title={t("title")} />
      <CatalogueView result={result} filters={filters} />
    </>
  );
}
