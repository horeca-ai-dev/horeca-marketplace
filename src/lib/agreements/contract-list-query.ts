/**
 * The URL of /buyer/contracts and /supplier/contracts → the input of `listAgreements` (D12-A3). Pure, no React.
 *
 *   ?status=requested|active|rejected|ended   ?page=<n>   ?open=<contract id>
 *
 * `listAgreements` filters by status only, so that is the one filter. A URL is typed by hand or shared, so the filter
 * is checked against the shared schema (`listAgreementsSchema`): a bad value is dropped (the default list), never a
 * 422 page for a typo. The domain validates the result again. `open` is passed on as it is: `getAgreement` answers
 * NotFound for a malformed or foreign id, which is the page's 404 (rule 6). There is no sort: the query lists the
 * newest request first, always. Same shape as order-list-query.ts.
 */
import {
  listAgreementsSchema,
  type ListAgreementsInput,
} from "@/lib/schemas/agreement";

type SearchParams = Record<string, string | string[] | undefined>;

export const CONTRACT_PAGE_SIZE = 25;

/** The URL parameter name of the filter (the table owns page and open). */
export const CONTRACT_FILTER_PARAMS = {
  status: "status",
} as const;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export type ContractListQuery = {
  input: ListAgreementsInput & { page: number; pageSize: number };
  /** Is the filter set? Decides between "no contracts yet" and "nothing matches". */
  filtered: boolean;
  /** The contract whose side panel is open, as given (not checked here). */
  openId: string | null;
};

export function readContractListQuery(params: SearchParams): ContractListQuery {
  const status = listAgreementsSchema.shape.status.safeParse(
    first(params[CONTRACT_FILTER_PARAMS.status]),
  ).data;
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;
  const open = first(params.open);

  return {
    input: { status, page, pageSize: CONTRACT_PAGE_SIZE },
    filtered: Boolean(status),
    openId: open ? open : null,
  };
}
