/**
 * The URL of /kupac/zahtjevi and /dobavljac/zahtjevi → the input of `listRfqs` (S5-A1). Pure, no React.
 *
 *   ?status=open|closed   ?page=<n>
 *
 * `listRfqs` filters by status only, so that is the one filter. A URL is typed by hand or shared, so the filter is
 * checked against the shared schema (`listRfqsSchema`): a bad value is dropped (the default list), never a 422 page
 * for a typo. The domain validates the result again. There is no sort (newest first, always) and no `open`: a row
 * opens the RFQ's own page. Same shape as contract-list-query.ts.
 */
import { listRfqsSchema, type RfqStatus } from "@/lib/schemas/rfq";

type SearchParams = Record<string, string | string[] | undefined>;

export const RFQ_PAGE_SIZE = 25;

/** The URL parameter name of the filter (the table owns the page). */
export const RFQ_FILTER_PARAMS = {
  status: "status",
} as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export type RfqListQuery = {
  input: { status: RfqStatus | undefined; page: number; pageSize: number };
  /** Is the filter set? Decides between "no requests yet" and "nothing matches". */
  filtered: boolean;
};

export function readRfqListQuery(params: SearchParams): RfqListQuery {
  const status = listRfqsSchema.shape.status.safeParse(
    first(params[RFQ_FILTER_PARAMS.status]),
  ).data;
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;

  return {
    input: { status, page, pageSize: RFQ_PAGE_SIZE },
    filtered: Boolean(status),
  };
}
