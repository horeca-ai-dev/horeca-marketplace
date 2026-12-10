/**
 * Links into the buyer's catalogue (D7-A2 breadcrumb; the catalogue screen itself is D7-A1).
 *
 * The catalogue keeps its whole state in URL parameters named after the keys of `searchProductsSchema`,
 * so the parameter name is tied to the schema here: renaming the key there fails the type check.
 */
import type { SearchProductsInput } from "@/lib/schemas/search";

/** The catalogue is the buyer area's home page (`nav.ts`). */
export const CATALOGUE_HREF = "/kupac";

/** The parameter the breadcrumb and the catalogue (catalogue-url.ts) share. */
export const CATEGORY_PARAM = "categoryId" satisfies keyof SearchProductsInput;

/** The catalogue narrowed to one category (and everything below it). */
export function catalogueCategoryHref(categoryId: string): string {
  const params = new URLSearchParams({ [CATEGORY_PARAM]: categoryId });
  return `${CATALOGUE_HREF}?${params.toString()}`;
}

/** `/kupac/proizvodi/<id>` — the product page. */
export function productHref(productId: string): string {
  return `/kupac/proizvodi/${encodeURIComponent(productId)}`;
}
