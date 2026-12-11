"use client";

/**
 * The supplier's RFQ inbox (S5-A1; matrix: rfq.view — only the RFQs this supplier is invited to).
 *
 * - Compact rows (40 px, supplier screen), newest first, server-side paging and the status filter in the URL. No
 *   sortable columns: `listRfqs` has a fixed order.
 * - A row opens the RFQ's own PAGE (`rowHref`), not the side panel: the quote form does not fit one (DESIGN.md).
 * - „Vaša ponuda" says in words whether this supplier has quoted; the quote's state is on the RFQ's page (the
 *   list read carries only the count).
 * - An open RFQ whose last day has passed says so next to its badge — text, not colour.
 * - As the table narrows, the number goes first (`low`), then the buyer (`medium`); stacked rows keep the title,
 *   the status, the last day and the own quote.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { TABLE_LINK } from "@/components/domain/data-table/table-url";
import { EmptyState } from "@/components/domain/empty-state";
import { useResetFilterHref } from "@/components/domain/rfq/rfqs-toolbar";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { rfqHref } from "@/lib/rfq/paths";
import type { RfqRow } from "@/lib/rfq/rfq-row";

const PRODUCTS_HREF = "/dobavljac/proizvodi";

export function SupplierRfqsTable({
  rows,
  filtered,
  pagination,
}: {
  rows: RfqRow[];
  filtered: boolean;
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations();
  const resetHref = useResetFilterHref();

  const col = dataTableColumns<RfqRow>();
  const columns = col.columns([
    col.accessor("title", {
      header: t("rfq.list.columns.title"),
      meta: { mobile: "title" },
    }),
    col.accessor("number", {
      header: t("rfq.list.columns.number"),
      meta: { mobile: "hidden", priority: "low" },
    }),
    col.accessor("buyerName", {
      header: t("rfq.list.columns.buyer"),
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("quantity", {
      header: t("rfq.list.columns.quantity"),
      cell: ({ row }) =>
        t("rfq.quantity", {
          quantity: row.original.quantity,
          unit: t(`catalogue.units.${row.original.unit}`),
        }),
      meta: { align: "end", mobile: "hidden" },
    }),
    col.accessor("dueDate", {
      header: t("rfq.list.columns.due"),
      meta: { align: "end", mobile: "meta" },
    }),
    col.accessor("status", {
      header: t("rfq.list.columns.status"),
      cell: ({ row }) => (
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge entity="rfq" status={row.original.status} />
          {row.original.duePassed ? (
            <span className="text-xs text-muted-foreground">
              {t("rfq.list.duePassed")}
            </span>
          ) : null}
        </span>
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("quoteCount", {
      header: t("rfq.list.columns.ownQuote"),
      cell: ({ getValue }) =>
        getValue() > 0
          ? t("rfq.list.ownQuote.sent")
          : t("rfq.list.ownQuote.none"),
      meta: { mobile: "meta" },
    }),
  ]);

  const empty = filtered ? (
    <EmptyState
      message={t("rfq.list.empty.noResults")}
      action={
        <Button asChild variant="secondary">
          <Link href={resetHref} {...TABLE_LINK}>
            {t("rfq.list.filters.reset")}
          </Link>
        </Button>
      }
    />
  ) : (
    <EmptyState
      message={t("rfq.list.empty.supplierNone")}
      action={
        <Button asChild>
          <Link href={PRODUCTS_HREF}>
            {t("rfq.list.empty.supplierNoneAction")}
          </Link>
        </Button>
      }
    />
  );

  return (
    <DataTable
      caption={t("rfq.list.supplierCaption")}
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      rowLabel={(row) => row.title}
      density="compact"
      rowHref={(row) => rfqHref("supplier", row.id)}
      empty={empty}
      pagination={pagination}
    />
  );
}
