/**
 * /admin/commission (D11-A2): the platform's commission & ledgers overview — four figures over all suppliers, then
 * every supplier with what is owed in which direction, paged in the URL (`?page=<n>`). A row opens that supplier's
 * ledger page (`[supplierId]`). Under the table: the default commission rate and the dialog that changes it
 * (`DefaultRate` → `setDefaultCommissionRateAction`). Recording a payout, an adjustment or a commission payment
 * belongs to the supplier's page (the next D11-A2 change).
 *
 * Reads in one transaction through Member B's queries only (rule 4, D11-B1): `listSupplierBalances` and
 * `getDefaultCommissionRate` (matrix: commission.report — the platform only). Every figure is the domain's: the KPIs are summed in money.ts
 * (`ledgerKpis`) over ALL suppliers, not only this page's; nothing is calculated here (rule 7). A buyer or a supplier
 * never gets here: requireArea answers 404.
 *
 * Open (Member B): platform sales are booked at checkout, so an unpaid card order already counts in a balance. The
 * screen shows the balance exactly as the domain gives it.
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { LedgerKpis } from "@/components/domain/ledger/ledger-kpis";
import { PageHeader } from "@/components/domain/shell/page-header";
import { ADMIN_COMMISSION_PATH } from "@/lib/ledger/admin-ledger";
import { readLedgerQuery } from "@/lib/ledger/ledger-view";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import {
  getDefaultCommissionRate,
  listSupplierBalances,
} from "@/server/domain/ledger";
import { loadPage } from "@/server/http/load-page";
import { DefaultRate } from "./default-rate";
import { SuppliersTable } from "./suppliers-table";

export default async function AdminCommissionPage({
  searchParams,
}: PageProps<"/admin/commission">) {
  const { actor } = await requireArea("/admin");
  const input = readLedgerQuery(await searchParams);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      overview: await listSupplierBalances(tx, actor, input),
      rate: await getDefaultCommissionRate(tx, actor),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="admin" />;
  const { overview, rate } = result.data;
  // A page past the end (an old link) is not "no suppliers": go to page 1.
  if (overview.items.length === 0 && input.page > 1) {
    redirect(pageHref(ADMIN_COMMISSION_PATH, new URLSearchParams(), 1));
  }

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.admin.commission")}
        description={t("adminLedger.description")}
      />
      <LedgerKpis kpis={overview.kpis} />
      <SuppliersTable
        rows={overview.items}
        pagination={{
          page: overview.page,
          pageSize: overview.pageSize,
          total: overview.total,
        }}
      />
      <DefaultRate rateBps={rate.rateBps} />
    </>
  );
}
