/**
 * /dev/style → "Catalogue" (D7-A1): the real components of the buyer's catalogue, drawn from the sample
 * ProductSearchResult — every state side by side, without needing a database or a search index.
 *
 *   ?catalogue=results | empty     which sample (empty + a query or a filter = "nothing matches")
 *   ?interpretation=pending|ready  the AI interpretation of the search (S4, D18-A1): the note in the summary line
 *                                  (it re-reads this page every 2 s, as on /kupac), or every filter in the URL
 *                                  shown as read from the sentence "kolica od inoksa do 200 €"
 *   ?images=<uuid>,<uuid>          real `ready` image ids on the tiles (the "Product page" parameter)
 *   ?q= ?sort= ?page= ?attr.* …    the catalogue's own parameters: the controls, the filter panel and the
 *                                  chips write them into THIS page's URL, exactly as on /kupac. The
 *                                  sample does not search, filter or sort: the tiles change only with
 *                                  the page number, the panel's facets only with the chosen category. (`sort`, `dir` and
 *                                  `page` are also the demo DataTable's parameters further up this
 *                                  sheet, so the two samples move each other; on /kupac there is one.)
 */
import Link from "next/link";
import { CatalogueNavigation } from "@/components/domain/catalogue/catalogue-navigation";
import { CatalogueView } from "@/components/domain/catalogue/catalogue-view";
import { HeaderSearch } from "@/components/domain/catalogue/header-search";
import { Button } from "@/components/ui/button";
import type { CatalogueInterpretation } from "@/lib/products/catalogue-interpretation";
import {
  catalogueHref,
  changeFilters,
  readCatalogueQuery,
  toUrlSearchParams,
  type SearchParamsRecord,
} from "@/lib/products/catalogue-url";
import { cn } from "@/lib/utils";
import {
  readCatalogueSample,
  sampleCategoryPath,
  sampleSearchResult,
  type CatalogueSample,
} from "./catalogue-fixture";
import { PreviewCart } from "./preview-cart";
import { parseSampleImageIds } from "./product-detail-fixture";
import { Section } from "./section";

const PATH = "/dev/style";
const SAMPLE_PARAM = "catalogue";
const INTERPRETATION_PARAM = "interpretation";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const STATES: { label: string; sample: CatalogueSample; q?: string }[] = [
  { label: "Results", sample: "results" },
  { label: "Nothing matches", sample: "empty", q: "frižider" },
  { label: "Empty catalogue", sample: "empty" },
];

export function CatalogueSection({
  searchParams,
}: {
  searchParams: SearchParamsRecord;
}) {
  const sample = readCatalogueSample(one(searchParams[SAMPLE_PARAM]));
  const imageIds = parseSampleImageIds(one(searchParams.images));
  const query = toUrlSearchParams(searchParams);
  const filters = readCatalogueQuery(query);
  const result = sampleSearchResult({
    sample,
    page: filters.page,
    imageIds,
    categoryId: filters.categoryId,
  });

  const interpretationSample = one(searchParams[INTERPRETATION_PARAM]);
  const interpretation: CatalogueInterpretation | null =
    interpretationSample === "pending"
      ? { status: "pending" }
      : interpretationSample === "ready"
        ? {
            status: "ready",
            sentence: "kolica od inoksa do 200 €",
            filters: {
              categoryId: filters.categoryId,
              minPriceCents: filters.minPriceCents,
              maxPriceCents: filters.maxPriceCents,
              supplierIds: filters.supplierIds,
              attributes: filters.attributes,
            },
          }
        : null;

  // A state link starts the catalogue over (no query, no page) and keeps the other sections' parameters.
  const stateHref = (state: (typeof STATES)[number]) => {
    const params = new URLSearchParams(query);
    params.set(SAMPLE_PARAM, state.sample);
    const fresh = changeFilters(readCatalogueQuery(""), { q: state.q });
    return `${catalogueHref(PATH, params, fresh)}#catalogue`;
  };
  const current = (state: (typeof STATES)[number]) =>
    state.sample === sample && Boolean(state.q) === Boolean(filters.q);

  return (
    <div id="catalogue">
      <Section
        title="Catalogue"
        note="The buyer's catalogue (D7-A1) from a sample search result: 20 products in pages of 8. Low stock and out of stock sit next to each other (tiles 5 and 6). Add ?images=<uuid>,<uuid> to see real photos. Choose a category in the panel to get the attribute filters (one of each type). The filters and chips write the URL, but the sample tiles are never filtered. The add buttons work on a pretend cart kept in this page's memory (nothing is saved, no drawer)."
      >
        <div className="mb-6 flex flex-wrap gap-2">
          {STATES.map((state) => (
            <Button
              key={state.label}
              asChild
              variant="ghost"
              className={cn(current(state) && "bg-selected font-semibold")}
            >
              <Link
                href={stateHref(state)}
                scroll={false}
                aria-current={current(state) || undefined}
              >
                {state.label}
              </Link>
            </Button>
          ))}
        </div>
        {/* On /kupac the layout provides the navigation; here the sample brings its own. */}
        <CatalogueNavigation>
          {/* On /kupac this box is in the header (D7-A4); here it searches the sample in place. */}
          <HeaderSearch cataloguePath={PATH} className="mb-6 max-w-md" />
          <PreviewCart>
            <CatalogueView
              result={result}
              filters={filters}
              interpretation={interpretation}
              categoryPath={sampleCategoryPath(filters.categoryId)}
            />
          </PreviewCart>
        </CatalogueNavigation>
      </Section>
    </div>
  );
}
