/**
 * /supplier/contracts (D9-A3, part 1; matrix: agreement.view, .accept, .reject — every supplier member):
 * the inbox of contract requests that wait for this supplier's answer. The contract e-mail to the supplier
 * links here. The list of all contracts (active, ended) comes with D12-A3.
 *
 * One read, through the domain, in one transaction (rule 4): `listAgreements` with status `requested`, newest
 * first — the supplier's own side only (the domain's `ownSide` and RLS). Paging lives in the URL (`?page=`).
 * Accept and reject are Server Actions (src/server/actions/agreements.ts), called from the table's dialogs.
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listAgreements } from "@/server/domain/agreements";
import { loadPage } from "@/server/http/load-page";
import { RequestsTable } from "./requests-table";
import { toRequestRow } from "./to-view";

const PAGE_SIZE = 25;
const PATH = "/supplier/contracts";

const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/** `?page=` as a page number; anything else is page 1. */
function readPage(value: string | undefined): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 1 ? page : 1;
}

export default async function SupplierContractsPage({
  searchParams,
}: PageProps<"/supplier/contracts">) {
  const { actor } = await requireArea("/supplier");
  const page = readPage(one((await searchParams).page));

  const result = await loadPage(() =>
    withTx(actor, (tx) =>
      listAgreements(tx, actor, {
        status: "requested",
        page,
        pageSize: PAGE_SIZE,
      }),
    ),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const requests = result.data;
  // A page past the end (the last request of a page was just decided) is not "no requests": go to page 1.
  if (requests.items.length === 0 && page > 1) {
    redirect(pageHref(PATH, new URLSearchParams(), 1));
  }

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.supplier.contracts")}
        description={t("agreements.inbox.description")}
      />
      <RequestsTable
        rows={requests.items.map(toRequestRow)}
        pagination={{
          page: requests.page,
          pageSize: requests.pageSize,
          total: requests.total,
        }}
      />
    </>
  );
}
