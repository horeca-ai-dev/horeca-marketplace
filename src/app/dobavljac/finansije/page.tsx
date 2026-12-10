/**
 * /dobavljac/finansije (D11-A1): the supplier's balance in words and its ledger entries, newest first, paged in the URL
 * (`?page=<n>`, ledger-view.ts). Read-only: payouts, adjustments and commission payments are the admin's (D11-A2).
 *
 * Reads in one transaction through Member B's query only (rule 4, D11-B1): `getOwnLedger`. The supplier is the
 * actor's active organization, never from the URL (rule 3); RLS (`ledger_read`) limits the rows again. The ledger is
 * owner-only (matrix: ledger.view): a supplier MEMBER gets Forbidden → the 403 page in place. A buyer or an admin never
 * gets here: requireArea answers 404. The balance is over ALL entries, not only this page's.
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { LedgerBalance } from "@/components/domain/ledger/ledger-balance";
import {
  LedgerEntriesTable,
  type LedgerRow,
} from "@/components/domain/ledger/ledger-entries-table";
import { PageHeader } from "@/components/domain/shell/page-header";
import { formatDate } from "@/lib/format";
import { readLedgerQuery } from "@/lib/ledger/ledger-view";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOwnLedger } from "@/server/domain/ledger";
import { loadPage } from "@/server/http/load-page";

const PATH = "/dobavljac/finansije";

export default async function SupplierLedgerPage({
  searchParams,
}: PageProps<"/dobavljac/finansije">) {
  const { actor } = await requireArea("/dobavljac");
  const input = readLedgerQuery(await searchParams);

  const result = await loadPage(() =>
    withTx(actor, (tx) => getOwnLedger(tx, actor, input)),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const ledger = result.data;
  // A page past the end (an old link) is not "no entries": go to page 1.
  if (ledger.entries.length === 0 && input.page > 1) {
    redirect(pageHref(PATH, new URLSearchParams(), 1));
  }

  const rows: LedgerRow[] = ledger.entries.map((entry) => ({
    ...entry,
    date: formatDate(new Date(entry.createdAt)),
  }));

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.supplier.ledger")}
        description={t("supplierLedger.description")}
      />
      <LedgerBalance
        balanceCents={ledger.totals.balanceCents}
        awaitingCardPaymentCents={ledger.totals.awaitingCardPaymentCents}
      />
      <LedgerEntriesTable
        rows={rows}
        pagination={{
          page: ledger.page,
          pageSize: ledger.pageSize,
          total: ledger.total,
        }}
      />
    </>
  );
}
