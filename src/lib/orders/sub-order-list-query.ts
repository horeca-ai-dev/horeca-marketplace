/**
 * The URL of /dobavljac/porudzbine → the input of `listSubOrders` (D10-A1). Pure, no React.
 *
 *   ?status=pending|confirmed|shipped|delivered|cancelled   ?mode=direct|platform   ?page=<n>   ?open=<sub-order id>
 *
 * A URL is typed by hand or shared, so every filter is checked on its own against the shared schema
 * (`listSubOrdersSchema`): a bad value is dropped (the default list), never a 422 page for a typo. The domain
 * validates the result again. `open` is passed on as it is: `getSubOrder` answers NotFound for a malformed or
 * foreign id, which is the page's 404 (rule 6). There is no sort: the query lists newest first, always.
 */
import {
  listSubOrdersSchema,
  type ListSubOrdersInput,
} from "@/lib/schemas/order";

type SearchParams = Record<string, string | string[] | undefined>;

export const SUB_ORDER_PAGE_SIZE = 25;

/** The URL parameter names of the filters (the table owns page and open). */
export const SUB_ORDER_FILTER_PARAMS = {
  status: "status",
  mode: "mode",
} as const;

const shape = listSubOrdersSchema.shape;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export type SubOrderListQuery = {
  input: ListSubOrdersInput & { page: number; pageSize: number };
  /** Is any filter set? Decides between "no sub-orders yet" and "nothing matches". */
  filtered: boolean;
  /** The sub-order whose side panel is open, as given (not checked here). */
  openId: string | null;
};

export function readSubOrderListQuery(params: SearchParams): SubOrderListQuery {
  const status = shape.status.safeParse(
    first(params[SUB_ORDER_FILTER_PARAMS.status]),
  ).data;
  const mode = shape.mode.safeParse(
    first(params[SUB_ORDER_FILTER_PARAMS.mode]),
  ).data;
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;
  const open = first(params.open);

  return {
    input: { status, mode, page, pageSize: SUB_ORDER_PAGE_SIZE },
    filtered: Boolean(status || mode),
    openId: open ? open : null,
  };
}
