/**
 * The admin's supplier screens (D16-A0) — paths and the list's URL, pure (no React).
 */
type SearchParams = Record<string, string | string[] | undefined>;

export const ADMIN_SUPPLIERS_PATH = "/admin/dobavljaci";
export const ADMIN_NEW_SUPPLIER_PATH = "/admin/dobavljaci/novi";

export const SUPPLIERS_PAGE_SIZE = 25;

/**
 * The URL of /admin/dobavljaci → the input of `listSuppliers`: only `?page=<n>`. A URL is typed by hand or shared, so
 * a bad page is page 1, never a 422 page. The domain validates the input again.
 */
export function readSuppliersQuery(params: SearchParams): {
  page: number;
  pageSize: number;
} {
  const raw = params.page;
  const pageNumber = Number(Array.isArray(raw) ? raw[0] : raw);
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;
  return { page, pageSize: SUPPLIERS_PAGE_SIZE };
}
