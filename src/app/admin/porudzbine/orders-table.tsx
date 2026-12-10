"use client";

/**
 * Every order on the platform (D12-A2; matrix: order.list — the platform reads all orders). Read-only.
 *
 * - Compact rows (admin screen), newest first, server-side paging and the two filters in the URL. No sortable
 *   columns: `listOrders` has a fixed order.
 * - "Kupac" is the buyer as copied at checkout; "Dobavljači" lists the suppliers' names (one sub-order each), as in
 *   the buyer's list.
 * - "Plaćanje" is the platform part's payment badge (orderPaymentBadgeOf); with nothing due to the platform the
 *   cell shows a dash, with the reason for screen readers.
 * - A row opens the side panel (`?open=<id>`); the page renders the panel itself (page.tsx).
 * - As the table narrows, the date goes first (`low`), then the buyer, the suppliers and the payment (`medium`);
 *   stacked rows below 768 px keep the number, the status, the amount and the date.
 * Same pattern as the buyer's order table (kupac/porudzbine/(list)/orders-table.tsx).
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { TABLE_LINK } from "@/components/domain/data-table/table-url";
import { usePanelNavigation } from "@/components/domain/data-table/use-panel-navigation";
import { EmptyState } from "@/components/domain/empty-state";
import { MoneyText } from "@/components/domain/money-text";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { orderPaymentBadgeOf } from "@/lib/orders/confirmation";
import type { OrderListItem } from "@/lib/schemas/order";
import { useResetFiltersHref } from "./orders-toolbar";

export type AdminOrderRow = OrderListItem & {
  /** Already formatted on the server (DD.MM.YYYY). */
  placed: string;
  /** The sub-orders' supplier names, by sub-order number, joined. */
  suppliers: string;
};

export function OrdersTable({
  rows,
  filtered,
  pagination,
}: {
  rows: AdminOrderRow[];
  filtered: boolean;
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("adminOrders");
  const panel = usePanelNavigation();
  const resetHref = useResetFiltersHref();

  const col = dataTableColumns<AdminOrderRow>();
  const columns = col.columns([
    col.accessor("number", {
      header: t("columns.number"),
      meta: { mobile: "title" },
    }),
    col.accessor("buyerName", {
      header: t("columns.buyer"),
      cell: ({ getValue }) => (
        <span className="block max-w-72 truncate">{getValue()}</span>
      ),
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("suppliers", {
      header: t("columns.suppliers"),
      cell: ({ getValue }) => (
        <span className="block max-w-72 truncate">{getValue()}</span>
      ),
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("status", {
      header: t("columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="order" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.display({
      id: "payment",
      header: t("columns.payment"),
      cell: ({ row }) => {
        const payment = orderPaymentBadgeOf(row.original);
        if (payment)
          return <StatusBadge entity="orderPayment" status={payment} />;
        return (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">{t("noPayment")}</span>
          </>
        );
      },
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("grossCents", {
      header: t("columns.gross"),
      cell: ({ getValue }) => <MoneyText cents={BigInt(getValue())} tabular />,
      meta: { align: "end", mobile: "meta" },
    }),
    col.accessor("placed", {
      header: t("columns.placed"),
      meta: { align: "end", mobile: "meta", priority: "low" },
    }),
  ]);

  const empty = filtered ? (
    <EmptyState
      message={t("empty.noResults")}
      action={
        <Button asChild variant="secondary">
          <Link href={resetHref} {...TABLE_LINK}>
            {t("filters.reset")}
          </Link>
        </Button>
      }
    />
  ) : (
    <EmptyState message={t("empty.none")} />
  );

  return (
    <DataTable
      caption={t("caption")}
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      rowLabel={(row) => `${row.number} (${row.placed})`}
      density="compact"
      openable
      rowAction={(row) => (
        <Button asChild variant="ghost">
          <Link {...panel.linkProps(row.id)}>{t("open")}</Link>
        </Button>
      )}
      empty={empty}
      pagination={pagination}
    />
  );
}
