/**
 * /admin/provizija/{supplierId} (D11-A2): one supplier's ledger for the platform — the balance in words, from the
 * platform's side ("Platforma duguje dobavljaču …" / "Dobavljač duguje platformi …"), and its entries, newest
 * first, paged in the URL (`?page=<n>`). Next to the balance: the entries the platform may record for this
 * supplier, each a secondary button that opens a short dialog (`RecordAmount`, `RecordAdjustment` →
 * src/server/actions/ledger.ts). Which are offered follows the figures the domain gave — never a flag of our own:
 *   balance > 0 (the platform owes)  → "Evidentirajte isplatu", up to `availableForPayoutCents` (#200: the balance
 *                                      less the part awaiting card payment); shown DISABLED with the reason in
 *                                      words when all of it awaits card payment (`payoutOffer`, admin-ledger.ts)
 *   balance < 0 (the supplier owes)  → "Evidentirajte uplatu provizije"
 *   always                           → "Evidentirajte ispravku"
 * The buttons only save a useless click: the domain decides again (a payout above the available amount is a 409).
 *
 * A page of its own, not a side panel (DESIGN.md → Operations mode, the exception to "Row → side panel"): a paged
 * six-column table does not fit a 480 px panel.
 *
 * Reads in one transaction through Member B's query only (rule 4, D11-B1): `getSupplierLedger` (matrix: ledger.view
 * — the platform reads any supplier's). `supplierId` in the URL names WHICH supplier the platform looks at; it is
 * never the actor's organization (rule 3). An id that is not a supplier (unknown, a buyer, the platform) → NotFound
 * → the 404 page; so is a segment that cannot be an id at all (the schema's own check, before the query). The
 * balance is over ALL entries, not only this page's, and is shown exactly as the domain gives it.
 */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { LedgerBalance } from "@/components/domain/ledger/ledger-balance";
import {
  LedgerEntriesTable,
  type LedgerRow,
} from "@/components/domain/ledger/ledger-entries-table";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import {
  ADMIN_COMMISSION_PATH,
  payoutOffer,
  supplierLedgerHref,
} from "@/lib/ledger/admin-ledger";
import { balanceStatement, readLedgerQuery } from "@/lib/ledger/ledger-view";
import { getSupplierLedgerSchema } from "@/lib/schemas/ledger";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getSupplierLedger } from "@/server/domain/ledger";
import { loadPage } from "@/server/http/load-page";
import { RecordAdjustment } from "./record-adjustment";
import { RecordAmount } from "./record-amount";

/** Ties the disabled payout button to the sentence that says why (`aria-describedby`). */
const PAYOUT_BLOCKED_ID = "payout-blocked-reason";

export default async function AdminSupplierLedgerPage({
  params,
  searchParams,
}: PageProps<"/admin/provizija/[supplierId]">) {
  const { actor } = await requireArea("/admin");
  const input = getSupplierLedgerSchema.safeParse({
    supplierId: (await params).supplierId,
    ...readLedgerQuery(await searchParams),
  });
  // A hand-typed segment that cannot be an organization id: there is no such supplier.
  if (!input.success) notFound();

  const result = await loadPage(() =>
    withTx(actor, (tx) => getSupplierLedger(tx, actor, input.data)),
  );
  if (!result.ok) return <ForbiddenPage area="admin" />;
  const ledger = result.data;
  // A page past the end (an old link) is not "no entries": go to page 1.
  if (ledger.entries.length === 0 && input.data.page > 1) {
    redirect(
      pageHref(
        supplierLedgerHref(ledger.supplier.id),
        new URLSearchParams(),
        1,
      ),
    );
  }

  const rows: LedgerRow[] = ledger.entries.map((entry) => ({
    ...entry,
    date: formatDate(new Date(entry.createdAt)),
  }));

  // The balance in words: who owes (`kind`) and how much, unsigned. The sign rule is ledger-view.ts's.
  const balance = balanceStatement(ledger.totals.balanceCents);
  const supplier = {
    supplierId: ledger.supplier.id,
    supplierName: ledger.supplier.legalName,
  };
  const payout = payoutOffer(ledger.totals);

  const t = await getTranslations("adminLedger");
  return (
    <>
      <PageHeader
        title={ledger.supplier.legalName}
        description={t("supplier.description")}
        action={
          <Button asChild variant="secondary">
            <Link href={ADMIN_COMMISSION_PATH}>{t("supplier.back")}</Link>
          </Button>
        }
      />
      {/* The balance, and to its right what the platform may record. Both end 32 px above the table. */}
      <div className="flex flex-wrap items-end justify-between gap-x-4">
        <LedgerBalance
          balanceCents={ledger.totals.balanceCents}
          awaitingCardPaymentCents={ledger.totals.awaitingCardPaymentCents}
          view="admin"
        />
        <div className="mb-8 flex flex-col items-start gap-2 md:items-end">
          <div
            role="group"
            aria-label={t("record.label")}
            className="flex flex-wrap justify-start gap-2 md:justify-end"
          >
            <RecordAmount
              kind="payout"
              offered={payout.state !== "hidden"}
              blockedReasonId={
                payout.state === "blocked" ? PAYOUT_BLOCKED_ID : undefined
              }
              statedCents={ledger.totals.availableForPayoutCents}
              maxCents={ledger.totals.availableForPayoutCents}
              {...supplier}
            />
            <RecordAmount
              kind="commissionPayment"
              offered={balance.kind === "supplierOwes"}
              statedCents={balance.amountCents}
              // At most what the supplier owes; nothing owed = nothing to record (the button is not offered then).
              maxCents={
                balance.kind === "supplierOwes" ? balance.amountCents : 0
              }
              {...supplier}
            />
            <RecordAdjustment {...supplier} />
          </div>
          {/* A disabled control always has its reason in words next to it (DESIGN.md → States). */}
          {payout.state === "blocked" ? (
            <p id={PAYOUT_BLOCKED_ID} className="text-sm text-muted-foreground">
              {t("record.payout.blocked")}
            </p>
          ) : null}
        </div>
      </div>
      <LedgerEntriesTable
        view="admin"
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
