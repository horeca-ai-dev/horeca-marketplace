/**
 * /supplier/contracts (D9-A3 inbox, D12-A3 list; matrix: agreement.view, .accept, .reject — every supplier member):
 * all of this supplier's contracts, newest request first — a compact table with the status filter and paging in the
 * URL (contract-list-query.ts, table-url.ts) and the open row's detail in the side panel (`?open=<id>`). The inbox is
 * part of the list: a `requested` row carries „Prihvatite" / „Odbijte" (contracts-table.tsx). The contract e-mail to
 * the supplier links here.
 *
 * Reads in one transaction through the domain only (rule 4): `listAgreements` and, with a panel open,
 * `getAgreement`. Both limit a supplier to its own contracts (the domain's `ownSide` and RLS); this page adds no
 * checks of its own. A malformed or another supplier's `?open=` id is NotFound → the area's 404 page (rule 6). A
 * buyer or an admin never gets here: requireArea answers 404. Accept, reject and end (the owner only) are Server
 * Actions (src/server/actions/agreements.ts), called from the table's dialogs.
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ContractPanel } from "@/components/domain/agreements/contract-panel";
import { ContractsToolbar } from "@/components/domain/agreements/contracts-toolbar";
import { SidePanel } from "@/components/domain/data-table/side-panel";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { readContractListQuery } from "@/lib/agreements/contract-list-query";
import { toContractRow } from "@/lib/agreements/contract-row";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getAgreement, listAgreements } from "@/server/domain/agreements";
import { can } from "@/server/domain/policy";
import { loadPage } from "@/server/http/load-page";
import { ContractsTable } from "./contracts-table";

const PATH = "/supplier/contracts";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}

export default async function SupplierContractsPage({
  searchParams,
}: PageProps<"/supplier/contracts">) {
  const { actor } = await requireArea("/supplier");
  const params = await searchParams;
  const { input, filtered, openId } = readContractListQuery(params);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      page: await listAgreements(tx, actor, input),
      open: openId
        ? await getAgreement(tx, actor, { agreementId: openId })
        : null,
    })),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { page, open } = result.data;
  // A page past the end (an old link, or the last request of a `requested` page was just decided) is not
  // "no contracts": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref(PATH, toQuery(params), 1));
  }

  // With no contracts at all there is nothing to filter: the empty state says what comes here.
  const none = page.total === 0 && !filtered;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.supplier.contracts")}
        description={t("agreements.list.supplierDescription")}
      />
      {none ? null : <ContractsToolbar filtered={filtered} />}
      <ContractsTable
        rows={page.items.map(toContractRow)}
        filtered={filtered}
        canEnd={can(actor, "agreement.end")}
        pagination={{
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        }}
      />
      {open ? (
        <SidePanel title={open.buyerName} rowId={open.id}>
          <ContractPanel contract={open} />
        </SidePanel>
      ) : null}
    </>
  );
}
