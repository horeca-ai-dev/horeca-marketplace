"use client";

/**
 * The buyer's orders (D10-A1; matrix: order.list — every buyer member, own organization's orders only). Read-only.
 *
 * - Comfortable rows (56 px, buyer screen), newest first, server-side paging and the status filter in the URL. No
 *   sortable columns: `listOrders` has a fixed order.
 * - "Dobavljači" lists the suppliers' names (one sub-order each), not a count: the names say whom to expect a
 *   delivery from; the panel shows every sub-order.
 * - "Plaćanje" is the platform part's payment badge (orderPaymentBadgeOf); with nothing due to the platform the
 *   cell shows a dash, with the reason for screen readers.
 * - A row opens the side panel (`?open=<id>`); the page renders the panel itself (page.tsx).
 * - As the table narrows, the date goes first (`low`), then the suppliers and the payment (`medium`); stacked rows
 *   below 768 px keep the number, the status, the amount and the date.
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
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import type { OrderListItem } from "@/lib/schemas/order";
import { useResetFilterHref } from "./orders-toolbar";

export type OrderRow = OrderListItem & {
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
  rows: OrderRow[];
  filtered: boolean;
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("buyerOrders");
  const panel = usePanelNavigation();
  const resetHref = useResetFilterHref();

  const col = dataTableColumns<OrderRow>();
  const columns = col.columns([
    col.accessor("number", {
      header: t("columns.number"),
      meta: { mobile: "title" },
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
    <EmptyState
      message={t("empty.none")}
      action={
        <Button asChild variant="secondary">
          <Link href={CATALOGUE_HREF}>{t("empty.noneAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <DataTable
      caption={t("caption")}
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      rowLabel={(row) => `${row.number} (${row.placed})`}
      density="comfortable"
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
