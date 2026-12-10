"use client";

/**
 * The admin's per-supplier overview (D11-A2; matrix: commission.report — the platform only): every supplier with its
 * commission, what was paid out to it, and what is owed in which direction.
 *
 * - Compact rows (admin screen), by legal name (`listSupplierBalances`' fixed order — no sortable columns), paged in
 *   the URL; the footer's page links replace the history entry (DESIGN.md).
 * - A row opens that supplier's own PAGE (`rowHref`), not a side panel: the page holds a paged table of entries,
 *   which does not fit a 480 px panel (DESIGN.md → Operations mode, the exception to "Row → side panel").
 * - Direction in words, never a bare + / − (DESIGN.md → Ledger): two amount columns, "Platforma duguje" (balance
 *   > 0) and "Dobavljač duguje" (balance < 0), each unsigned; the other side is a dash. A settled supplier has a dash
 *   in both. The split is `owedColumns` (admin-ledger.ts); the balance itself is the domain's.
 * - Stacked rows (< 768 px) have no column headers, so there the "Platforma duguje" column carries the row's ONE
 *   statement in words ("Dobavljač duguje 4,00 €", "Izmireno"), and the "Dobavljač duguje" column is left out.
 * - As the table narrows, "Isplaćeno" goes first (`low`), then "Provizija" (`medium`): the debts stay.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import {
  DataTable,
  RESPONSIVE,
} from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { MoneyText } from "@/components/domain/money-text";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { owedColumns, supplierLedgerHref } from "@/lib/ledger/admin-ledger";
import type { SupplierBalanceRow } from "@/lib/schemas/ledger";

function Dash() {
  return <span aria-hidden="true">—</span>;
}

/** An unsigned amount of one of the two "owed" columns, or a dash when the balance is not on that side. */
function Owed({ cents }: { cents: number | null }) {
  return cents === null ? (
    <Dash />
  ) : (
    <MoneyText cents={BigInt(cents)} tabular />
  );
}

export function SuppliersTable({
  rows,
  pagination,
}: {
  rows: SupplierBalanceRow[];
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("adminLedger.suppliers");

  const col = dataTableColumns<SupplierBalanceRow>();
  const columns = col.columns([
    col.accessor("legalName", {
      header: t("columns.supplier"),
      meta: { mobile: "title" },
    }),
    col.accessor("status", {
      header: t("columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="supplier" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("commissionCents", {
      header: t("columns.commission"),
      cell: ({ getValue }) => <MoneyText cents={BigInt(getValue())} tabular />,
      meta: { align: "end", mobile: "hidden", priority: "medium" },
    }),
    col.accessor("paidOutCents", {
      header: t("columns.paidOut"),
      cell: ({ getValue }) => <MoneyText cents={BigInt(getValue())} tabular />,
      meta: { align: "end", mobile: "hidden", priority: "low" },
    }),
    col.display({
      id: "platformOwes",
      header: t("columns.platformOwes"),
      cell: ({ row }) => {
        const { platformOwesCents, supplierOwesCents } = owedColumns(
          row.original.balanceCents,
        );
        return (
          <>
            <span className={RESPONSIVE.table}>
              <Owed cents={platformOwesCents} />
            </span>
            <span className={RESPONSIVE.stacked}>
              {platformOwesCents !== null ? (
                <>
                  {t("columns.platformOwes")}{" "}
                  <MoneyText cents={BigInt(platformOwesCents)} />
                </>
              ) : supplierOwesCents !== null ? (
                <>
                  {t("columns.supplierOwes")}{" "}
                  <MoneyText cents={BigInt(supplierOwesCents)} />
                </>
              ) : (
                t("settled")
              )}
            </span>
          </>
        );
      },
      meta: { align: "end", mobile: "meta" },
    }),
    col.display({
      id: "supplierOwes",
      header: t("columns.supplierOwes"),
      cell: ({ row }) => (
        <Owed
          cents={owedColumns(row.original.balanceCents).supplierOwesCents}
        />
      ),
      meta: { align: "end", mobile: "hidden" },
    }),
  ]);

  const empty = (
    <EmptyState
      message={t("empty.none")}
      action={
        <Button asChild variant="secondary">
          <Link href="/admin/dobavljaci">{t("empty.noneAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <DataTable
      caption={t("caption")}
      columns={columns}
      data={rows}
      getRowId={(row) => row.supplierId}
      rowLabel={(row) => row.legalName}
      rowHref={(row) => supplierLedgerHref(row.supplierId)}
      density="compact"
      empty={empty}
      pagination={pagination}
    />
  );
}
