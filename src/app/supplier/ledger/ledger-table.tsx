"use client";

/**
 * The supplier's ledger entries (D11-A1; matrix: ledger.view — the supplier OWNER, own entries only). Read-only.
 *
 * - Compact rows (supplier screen), newest first, server-side paging in the URL (the footer's page links replace the
 *   history entry, DESIGN.md). No sortable columns and no side panel: `getOwnLedger` has a fixed order, and an entry
 *   has nothing more to show than its row.
 * - Direction in words, never a bare + / − (DESIGN.md → Ledger): two amount columns, "U Vašu korist" (amount > 0:
 *   the platform owes You more) and "Na Vaš teret" (amount < 0), each unsigned; the other side is a dash. The
 *   direction comes from the sign (ledger-view.ts), not from the type.
 * - Stacked rows (< 768 px) have no column headers, so there the "U Vašu korist" column carries the row's ONE amount
 *   with its direction word ("Na Vaš teret 7,00 €"), and the "Na Vaš teret" column is left out.
 * - "Referenca": a sub-order entry links to that sub-order's side panel on /supplier/orders; a platform entry
 *   (payout, adjustment, commission payment) shows its bank reference. "Napomena" is the platform's note on those
 *   entries; a sub-order entry has none (its stored description is only the type and the number again).
 * - As the table narrows, the note goes first (`low`), then the reference (`medium`).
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
import { Button } from "@/components/ui/button";
import { entryDirection } from "@/lib/ledger/ledger-view";
import type { LedgerEntry } from "@/lib/schemas/ledger";

export type LedgerRow = LedgerEntry & {
  /** Already formatted on the server (DD.MM.YYYY). */
  date: string;
};

const ORDERS_HREF = "/supplier/orders";

/** The sub-order's side panel on the sub-order list (D10-A1). */
function subOrderHref(subOrderId: string): string {
  return `${ORDERS_HREF}?${new URLSearchParams({ open: subOrderId })}`;
}

function Dash() {
  return <span aria-hidden="true">—</span>;
}

/** The amount without its sign: the column (or, in stacked rows, the word before it) says the direction. */
function unsigned(cents: number): bigint {
  return BigInt(Math.abs(cents));
}

export function LedgerTable({
  rows,
  pagination,
}: {
  rows: LedgerRow[];
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("supplierLedger");

  const col = dataTableColumns<LedgerRow>();
  const columns = col.columns([
    col.accessor("date", {
      header: t("columns.date"),
      meta: { mobile: "meta" },
    }),
    col.accessor("type", {
      header: t("columns.type"),
      cell: ({ getValue }) => t(`types.${getValue()}`),
      meta: { mobile: "title" },
    }),
    col.display({
      id: "reference",
      header: t("columns.reference"),
      cell: ({ row }) => {
        const { subOrderId, subOrderNumber, reference } = row.original;
        if (subOrderId)
          return (
            <Link
              href={subOrderHref(subOrderId)}
              className="rounded-md underline-offset-4 hover:underline"
            >
              {subOrderNumber ?? reference}
            </Link>
          );
        return reference ?? <Dash />;
      },
      meta: { mobile: "meta", priority: "medium" },
    }),
    col.display({
      id: "note",
      header: t("columns.note"),
      cell: ({ row }) => {
        const { subOrderId, description, type } = row.original;
        // A payout without a note is stored as "Isplata": the type column says that already.
        if (subOrderId || description === t(`types.${type}`)) return <Dash />;
        return description;
      },
      meta: { mobile: "hidden", priority: "low" },
    }),
    col.display({
      id: "credit",
      header: t("columns.credit"),
      cell: ({ row }) => {
        const cents = row.original.amountCents;
        const direction = entryDirection(cents);
        return (
          <>
            <span className={RESPONSIVE.table}>
              {direction === "credit" ? (
                <MoneyText cents={unsigned(cents)} tabular />
              ) : (
                <Dash />
              )}
            </span>
            <span className={RESPONSIVE.stacked}>
              {t(`columns.${direction}`)} <MoneyText cents={unsigned(cents)} />
            </span>
          </>
        );
      },
      meta: { align: "end", mobile: "meta" },
    }),
    col.display({
      id: "debit",
      header: t("columns.debit"),
      cell: ({ row }) => {
        const cents = row.original.amountCents;
        return entryDirection(cents) === "debit" ? (
          <MoneyText cents={unsigned(cents)} tabular />
        ) : (
          <Dash />
        );
      },
      meta: { align: "end", mobile: "hidden" },
    }),
  ]);

  const empty = (
    <EmptyState
      message={t("empty.none")}
      action={
        <Button asChild variant="secondary">
          <Link href={ORDERS_HREF}>{t("empty.noneAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <DataTable
      caption={t("caption")}
      columns={columns}
      data={rows}
      getRowId={(row) => String(row.id)}
      rowLabel={(row) => `${t(`types.${row.type}`)} ${row.date}`}
      density="compact"
      empty={empty}
      pagination={pagination}
    />
  );
}
