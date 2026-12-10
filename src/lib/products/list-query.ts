/**
 * The URL of /dobavljac/proizvodi → the input of `listProducts` (D6-A1). Pure, no React.
 *
 *   ?q=<name or SKU>  ?status=draft|active|archived  ?category=<leaf id>
 *   ?sort=name|sku|basePriceCents|status|updatedAt  ?dir=asc|desc  ?page=<n>     (table-url.ts)
 *
 * A URL is typed by hand or shared, so every parameter is checked on its own against the shared schema
 * (`listProductsSchema`): a bad value is dropped (the default list), never a 422 page for a typo. The
 * domain validates the result again.
 */
import {
  listProductsSchema,
  type ListProductsInput,
} from "@/lib/schemas/product";

type SearchParams = Record<string, string | string[] | undefined>;

export const PAGE_SIZE = 25;

/** The URL parameter names of the filters (the table owns sort, dir and page). */
export const FILTER_PARAMS = {
  q: "q",
  status: "status",
  category: "category",
} as const;

const shape = listProductsSchema.shape;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The parameter if the schema accepts it, otherwise undefined. */
function valid<T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  value: unknown,
): T | undefined {
  if (value === undefined || value === "") return undefined;
  const result = schema.safeParse(value);
  return result.success ? result.data : undefined;
}

export type ProductListQuery = {
  input: ListProductsInput & { page: number; pageSize: number };
  /** Is any filter set? Decides between "no products yet" and "nothing matches". */
  filtered: boolean;
};

export function readProductListQuery(params: SearchParams): ProductListQuery {
  const q = valid(shape.q, first(params[FILTER_PARAMS.q])) || undefined;
  const status = valid(shape.status, first(params[FILTER_PARAMS.status]));
  const categoryId = valid(
    shape.categoryId,
    first(params[FILTER_PARAMS.category]),
  );
  const sort = valid(shape.sort, first(params.sort));
  const dir = sort ? valid(shape.dir, first(params.dir)) : undefined;
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;

  return {
    input: { q, status, categoryId, sort, dir, page, pageSize: PAGE_SIZE },
    filtered: Boolean(q || status || categoryId),
  };
}
