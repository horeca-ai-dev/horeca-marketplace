"use client";

/**
 * The supplier's sub-orders (D10-A1; matrix: subOrder.list — every supplier member, own sub-orders only). Read-only:
 * the status transitions come with D12-A1.
 *
 * - Compact rows (supplier screen), newest first, server-side paging and filters in the URL. No sortable columns:
 *   `listSubOrders` has a fixed order.
 * - "Plaćanje" is the "order paid?" badge of a platform sub-order (paymentBadgeOf, the buyer's rule); a direct one
 *   shows a dash, with the reason for screen readers.
 * - A row opens the side panel (`?open=<id>`); the page renders the panel itself (page.tsx).
 * - As the table narrows, the date goes first (`low`), then the payment (`medium`); stacked rows below 768 px keep
 *   the number, the buyer, the status and the amount.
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
import { paymentBadgeOf } from "@/lib/orders/confirmation";
import type { SubOrderListItem } from "@/lib/schemas/order";
import { useResetFiltersHref } from "./sub-orders-toolbar";

export type SubOrderRow = SubOrderListItem & {
  /** Already formatted on the server (DD.MM.YYYY). */
  placed: string;
};

const PRODUCTS_HREF = "/dobavljac/proizvodi";

export function SubOrdersTable({
  rows,
  filtered,
  pagination,
}: {
  rows: SubOrderRow[];
  filtered: boolean;
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("supplierOrders");
  const panel = usePanelNavigation();
  const resetHref = useResetFiltersHref();

  const col = dataTableColumns<SubOrderRow>();
  const columns = col.columns([
    col.accessor("number", {
      header: t("columns.number"),
      meta: { mobile: "title" },
    }),
    col.accessor("buyerName", {
      header: t("columns.buyer"),
      meta: { mobile: "meta" },
    }),
    col.accessor("mode", {
      header: t("columns.mode"),
      cell: ({ getValue }) => (
        <StatusBadge entity="purchaseMode" status={getValue()} />
      ),
      meta: { mobile: "hidden" },
    }),
    col.accessor("status", {
      header: t("columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="subOrder" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.display({
      id: "payment",
      header: t("columns.payment"),
      cell: ({ row }) => {
        const payment = paymentBadgeOf(row.original);
        if (payment)
          return <StatusBadge entity="orderPayment" status={payment} />;
        return (
          <>
            <span aria-hidden="true">—</span>
            {row.original.mode === "direct" ? (
              <span className="sr-only">{t("noPayment")}</span>
            ) : null}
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
      meta: { align: "end", mobile: "hidden", priority: "low" },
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
          <Link href={PRODUCTS_HREF}>{t("empty.noneAction")}</Link>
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
      rowLabel={(row) => `${row.number} (${row.buyerName})`}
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
