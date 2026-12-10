/**
 * The URL of /admin/porudzbine → the input of `listOrders` (D12-A2). Pure, no React.
 *
 *   ?status=in_progress|completed|cancelled   ?payment=unpaid|paid|refund_due|not_applicable   ?page=<n>   ?open=<order id>
 *
 * The platform's list of every order, with the two filters `listOrders` has: the order's status and its payment
 * status. A URL is typed by hand or shared, so each filter is checked against the shared schema (`listOrdersSchema`):
 * a bad value is dropped (the default list), never a 422 page for a typo. The domain validates the result again.
 * `open` is passed on as it is: `getOrder` answers NotFound for a malformed id, which is the page's 404 (rule 6).
 * There is no sort: the query lists newest first, always. Same shape as order-list-query.ts (the buyer's list).
 */
import { listOrdersSchema, type ListOrdersInput } from "@/lib/schemas/order";

type SearchParams = Record<string, string | string[] | undefined>;

export const ADMIN_ORDER_PAGE_SIZE = 25;

/** The URL parameter names of the filters (the table owns page and open). */
export const ADMIN_ORDER_FILTER_PARAMS = {
  status: "status",
  paymentStatus: "payment",
} as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export type AdminOrderListQuery = {
  input: ListOrdersInput & { page: number; pageSize: number };
  /** Is any filter set? Decides between "no orders yet" and "nothing matches". */
  filtered: boolean;
  /** The order whose side panel is open, as given (not checked here). */
  openId: string | null;
};

export function readAdminOrderListQuery(
  params: SearchParams,
): AdminOrderListQuery {
  const status = listOrdersSchema.shape.status.safeParse(
    first(params[ADMIN_ORDER_FILTER_PARAMS.status]),
  ).data;
  const paymentStatus = listOrdersSchema.shape.paymentStatus.safeParse(
    first(params[ADMIN_ORDER_FILTER_PARAMS.paymentStatus]),
  ).data;
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;
  const open = first(params.open);

  return {
    input: { status, paymentStatus, page, pageSize: ADMIN_ORDER_PAGE_SIZE },
    filtered: Boolean(status || paymentStatus),
    openId: open ? open : null,
  };
}
