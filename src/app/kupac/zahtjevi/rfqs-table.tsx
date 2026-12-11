"use client";

/**
 * The buyer's requests for quote (S5-A1; matrix: rfq.view — every buyer member, own organization's RFQs only).
 *
 * - Comfortable rows (56 px, buyer screen), newest first, server-side paging and the status filter in the URL. No
 *   sortable columns: `listRfqs` has a fixed order.
 * - A row opens the RFQ's own PAGE (`rowHref`), not the side panel: the quote comparison is a six-column table.
 * - „Ponude" is how many quotes came; an open RFQ whose last day has passed says so next to its badge — text, not
 *   colour.
 * - As the table narrows, the number goes first (`low`), then the quantity (`medium`); stacked rows keep the
 *   title, the status, the last day and the quote count.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import {
  DataTable,
  StackedLabel,
} from "@/components/domain/data-table/data-table";
import { TABLE_LINK } from "@/components/domain/data-table/table-url";
import { EmptyState } from "@/components/domain/empty-state";
import { useResetFilterHref } from "@/components/domain/rfq/rfqs-toolbar";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { NEW_RFQ_HREF, rfqHref } from "@/lib/rfq/paths";
import type { RfqRow } from "@/lib/rfq/rfq-row";

export function BuyerRfqsTable({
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
    col.accessor("quantity", {
      header: t("rfq.list.columns.quantity"),
      cell: ({ row }) =>
        t("rfq.quantity", {
          quantity: row.original.quantity,
          unit: t(`catalogue.units.${row.original.unit}`),
        }),
      meta: { align: "end", mobile: "hidden", priority: "medium" },
    }),
    col.accessor("dueDate", {
      header: t("rfq.list.columns.due"),
      cell: ({ getValue }) => (
        <>
          <StackedLabel>{t("rfq.list.columns.due")}</StackedLabel>
          {getValue()}
        </>
      ),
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
      header: t("rfq.list.columns.quotes"),
      cell: ({ getValue }) => (
        <>
          <StackedLabel>{t("rfq.list.columns.quotes")}</StackedLabel>
          {getValue()}
        </>
      ),
      meta: { align: "end", mobile: "meta" },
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
      message={t("rfq.list.empty.buyerNone")}
      // Secondary: the header's „Novi zahtjev" is the view's one green button.
      action={
        <Button asChild variant="secondary">
          <Link href={NEW_RFQ_HREF}>{t("rfq.list.empty.buyerNoneAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <DataTable
      caption={t("rfq.list.buyerCaption")}
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      rowLabel={(row) => row.title}
      density="comfortable"
      rowHref={(row) => rfqHref("buyer", row.id)}
      empty={empty}
      pagination={pagination}
    />
  );
}
