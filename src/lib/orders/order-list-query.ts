/**
 * The URL of /kupac/porudzbine → the input of `listOrders` (D10-A1). Pure, no React.
 *
 *   ?status=in_progress|completed|cancelled   ?page=<n>   ?open=<order id>
 *
 * `listOrders` filters by the order's status only, so that is the one filter. A URL is typed by hand or shared, so
 * the filter is checked against the shared schema (`listOrdersSchema`): a bad value is dropped (the default list),
 * never a 422 page for a typo. The domain validates the result again. `open` is passed on as it is: `getOrder`
 * answers NotFound for a malformed or foreign id, which is the page's 404 (rule 6). There is no sort: the query
 * lists newest first, always. Same shape as sub-order-list-query.ts (the supplier's list).
 */
import { listOrdersSchema, type ListOrdersInput } from "@/lib/schemas/order";

type SearchParams = Record<string, string | string[] | undefined>;

export const ORDER_PAGE_SIZE = 25;

/** The URL parameter name of the filter (the table owns page and open). */
export const ORDER_FILTER_PARAMS = {
  status: "status",
} as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export type OrderListQuery = {
  input: ListOrdersInput & { page: number; pageSize: number };
  /** Is the filter set? Decides between "no orders yet" and "nothing matches". */
  filtered: boolean;
  /** The order whose side panel is open, as given (not checked here). */
  openId: string | null;
};

export function readOrderListQuery(params: SearchParams): OrderListQuery {
  const status = listOrdersSchema.shape.status.safeParse(
    first(params[ORDER_FILTER_PARAMS.status]),
  ).data;
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;
  const open = first(params.open);

  return {
    input: { status, page, pageSize: ORDER_PAGE_SIZE },
    filtered: Boolean(status),
    openId: open ? open : null,
  };
}
