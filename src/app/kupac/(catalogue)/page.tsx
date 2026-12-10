/**
 * /kupac (D7-A1; matrix: catalogue.search) — the buyer's catalogue.
 *
 * The whole state (query, filters, sort, page) is in the URL. `readCatalogueQuery` turns it into valid
 * filters — what the schema rejects is dropped, so an old or mistyped link still shows a catalogue — and
 * `searchProducts` parses them again and decides what this actor may see (rule 12: the only way the
 * catalogue is searched; it opens its own transaction after the search call, rule 11).
 *
 * After the search the URL is corrected once if needed ("URL CLEANUP" below): filters the server ignored as
 * stale are removed, and a page past the last one (an old link, fewer results now) becomes the last page.
 *
 * AI interpretation of a search sentence (stretch S4, D18-A1; `catalogue-interpretation.ts` has the URL format):
 * when the URL carries the `nl` request id, the interpretation is read BEFORE the search (one row) and
 * `nextInterpretationStep` decides — pending: the plain search with a note that polls; ready: one redirect to the
 * interpreted filters (history replaced); failed, not readable or AI off: one redirect to the plain URL, no message.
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
import { env } from "@/env";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import {
  nextInterpretationStep,
  readInterpretationMarker,
  withInterpretation,
  type CatalogueInterpretation,
} from "@/lib/products/catalogue-interpretation";
import {
  catalogueHref,
  changePage,
  readCatalogueQuery,
  toUrlSearchParams,
  withoutIgnoredFilters,
} from "@/lib/products/catalogue-url";
import { categoryPathOf } from "@/lib/products/category-path";
import type { SearchInterpretationView } from "@/lib/schemas/ai-search";
import { getSearchInterpretation } from "@/server/ai/search";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { listCategoryTree } from "@/server/domain/categories";
import { Conflict, Forbidden, NotFound } from "@/server/domain/errors";
import { loadPage } from "@/server/http/load-page";
import { searchProducts } from "@/server/search/search-products";

/**
 * The interpretation behind the URL's `nl`, or null when there is none to show: AI is off, the id is not a
 * request of this organization (a link from somebody else), or the domain refuses. By the contract every one of
 * these means "the plain search", so they are not errors of the page; anything else (the database) still is.
 */
async function readInterpretation(
  actor: Actor,
  query: URLSearchParams,
): Promise<SearchInterpretationView | null> {
  const marker = readInterpretationMarker(query);
  if (!marker || !env.AI_ENABLED) return null;
  try {
    return await withTx(actor, (tx) =>
      getSearchInterpretation(tx, actor, { requestId: marker.requestId }),
    );
  } catch (error) {
    if (
      error instanceof NotFound ||
      error instanceof Conflict ||
      error instanceof Forbidden
    ) {
      return null;
    }
    throw error;
  }
}

export default async function CataloguePage({
  searchParams,
}: PageProps<"/kupac">) {
  const { actor } = await requireArea("/kupac");
  const query = toUrlSearchParams(await searchParams);
  const filters = readCatalogueQuery(query);

  const step = nextInterpretationStep({
    query,
    filters,
    view: await readInterpretation(actor, query),
  });
  if (step.kind === "strip") {
    redirect(
      withInterpretation(catalogueHref(CATALOGUE_HREF, query, filters), null),
    );
  }
  if (step.kind === "apply") {
    redirect(
      withInterpretation(
        catalogueHref(CATALOGUE_HREF, query, step.filters),
        // The marker is there: `apply` only follows a readable one.
        {
          requestId: readInterpretationMarker(query)!.requestId,
          appliedFrom: step.sentence,
        },
      ),
    );
  }
  const interpretation: CatalogueInterpretation | null =
    step.kind === "pending"
      ? { status: "pending" }
      : step.kind === "show"
        ? {
            status: "ready",
            filters: step.interpreted,
            sentence: step.sentence,
          }
        : null;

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
        interpretation={interpretation}
        categoryPath={
          filters.categoryId === undefined
            ? []
            : categoryPathOf(tree, filters.categoryId)
        }
      />
    </>
  );
}
