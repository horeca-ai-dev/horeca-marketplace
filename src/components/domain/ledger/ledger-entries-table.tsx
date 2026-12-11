"use client";

/**
 * A supplier's ledger entries: the supplier's own screen (D11-A1; matrix: ledger.view — the supplier OWNER, own
 * entries only) and, from D11-A2, the admin's page of one supplier. Read-only. It lives here, not next to one page,
 * because both screens draw the same table.
 *
 * - Compact rows (supplier screen), newest first, server-side paging in the URL (the footer's page links replace the
 *   history entry, DESIGN.md). No sortable columns and no side panel: `getOwnLedger` has a fixed order, and an entry
 *   has nothing more to show than its row.
 * - Direction in words, never a bare + / − (DESIGN.md → Ledger): two amount columns, "U Vašu korist" (amount > 0:
 *   the platform owes You more) and "Na Vaš teret" (amount < 0), each unsigned; the other side is a dash. The
 *   direction comes from the sign (ledger-view.ts), not from the type.
 * - Stacked rows (< 768 px) have no column headers, so there the "U Vašu korist" column carries the row's ONE amount
 *   with its direction word ("Na Vaš teret 7,00 €"), and the "Na Vaš teret" column is left out.
 * - `view` (ledger-view.ts): the `supplier` reads "U Vašu korist" / "Na Vaš teret", the `admin` reads the same two
 *   columns as "U korist dobavljača" / "Na teret dobavljača" — the same sign rule, the platform's wording. The two
 *   catalogue namespaces (`VIEWS`) have the same keys. The entry-type labels are one set for both (`ledger.types`).
 * - "Referenca": a sub-order entry links to that sub-order's side panel on /dobavljac/porudzbine (the admin sees the
 *   number as text; the admin's order screen, /admin/porudzbine (D12-A2), is not linked from here); a platform entry
 *   (payout, adjustment, commission payment) shows its bank reference. "Napomena" is the platform's note on those
 *   entries; a sub-order entry has none (`entryNote`, ledger-view.ts).
 * - As the table narrows, the note's column goes first (`low`) — and the note moves under the entry's type, so it
 *   can be read at every width, stacked rows included (D20-A1: it is the reason for an adjustment). The reference
 *   stays.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import {
  DataTable,
  RESPONSIVE,
} from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { cn } from "@/lib/utils";
import { MoneyText } from "@/components/domain/money-text";
import { Button } from "@/components/ui/button";
import {
  entryDirection,
  entryNote,
  type LedgerView,
} from "@/lib/ledger/ledger-view";
import type { LedgerEntry } from "@/lib/schemas/ledger";
import { TEXT_LINK_QUIET } from "@/components/domain/text-link";

export type LedgerRow = LedgerEntry & {
  /** Already formatted on the server (DD.MM.YYYY). */
  date: string;
};

const ORDERS_HREF = "/dobavljac/porudzbine";

/**
 * Per view: the catalogue namespace, where the empty state's one action goes, and whether a sub-order number is a
 * link (the supplier's sub-order list exists; the admin's order screen is still a placeholder).
 */
const VIEWS = {
  supplier: {
    namespace: "supplierLedger",
    emptyHref: ORDERS_HREF,
    linksSubOrders: true,
  },
  admin: {
    namespace: "adminLedger.entries",
    emptyHref: "/admin/provizija",
    linksSubOrders: false,
  },
} as const;

/** The sub-order's side panel on the supplier's sub-order list (D10-A1). */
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

export function LedgerEntriesTable({
  rows,
  pagination,
  view = "supplier",
}: {
  rows: LedgerRow[];
  pagination: { page: number; pageSize: number; total: number };
  view?: LedgerView;
}) {
  const { namespace, emptyHref, linksSubOrders } = VIEWS[view];
  const t = useTranslations(namespace);
  const tType = useTranslations("ledger.types");

  const col = dataTableColumns<LedgerRow>();
  const columns = col.columns([
    col.accessor("date", {
      header: t("columns.date"),
      meta: { mobile: "meta" },
    }),
    col.accessor("type", {
      header: t("columns.type"),
      cell: ({ row, getValue }) => {
        const note = entryNote(row.original, tType(getValue()));
        return (
          <>
            {tType(getValue())}
            {note ? (
              <span
                className={cn(
                  RESPONSIVE.withoutLow,
                  "block text-xs font-normal text-muted-foreground",
                )}
              >
                {note}
              </span>
            ) : null}
          </>
        );
      },
      meta: { mobile: "title" },
    }),
    col.display({
      id: "reference",
      header: t("columns.reference"),
      cell: ({ row }) => {
        const { subOrderId, subOrderNumber, reference } = row.original;
        if (subOrderId && linksSubOrders)
          return (
            <Link href={subOrderHref(subOrderId)} className={TEXT_LINK_QUIET}>
              {subOrderNumber ?? reference}
            </Link>
          );
        const text = subOrderId ? (subOrderNumber ?? reference) : reference;
        return text ?? <Dash />;
      },
      meta: { mobile: "meta" },
    }),
    col.display({
      id: "note",
      header: t("columns.note"),
      cell: ({ row }) =>
        entryNote(row.original, tType(row.original.type)) ?? <Dash />,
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
          <Link href={emptyHref}>{t("empty.noneAction")}</Link>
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
      rowLabel={(row) => `${tType(row.type)} ${row.date}`}
      density="compact"
      empty={empty}
      pagination={pagination}
    />
  );
}
