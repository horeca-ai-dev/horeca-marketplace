"use client";

/**
 * The quote comparison of one RFQ (S5-A2; ADR 019 §3–5): one row per INVITED supplier — its quote, or „Bez ponude"
 * while it has not sent one — so the buyer sees who answered and compares the answers in one framed table.
 *
 * - Columns: supplier · net unit price (with „Ukupno sa PDV-om" for the whole quantity under it — the amount the
 *   buyer would be charged, from the read, never calculated here) · VAT rate · lead time · valid until · state.
 *   Amounts, days and dates are right-aligned in tabular figures.
 * - „Prihvatite" (the row's one visible action, a ghost button) is there only when the read offers at least one
 *   purchase mode (`acceptModes`: RFQ open, quote submitted, not expired). It opens the accept dialog, which holds
 *   the view's one green button.
 * - No sorting, no paging (at most five rows), nothing in the URL; rows open nothing.
 * - As the table narrows, the lead time goes first (`low`), then the VAT rate (`medium`); stacked rows keep the
 *   supplier, the price with its total, valid until and the state.
 * - A supplier's note is listed under the table by the page — in full, not behind a hover.
 */
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import {
  DataTable,
  RESPONSIVE,
  StackedLabel,
} from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { MoneyText } from "@/components/domain/money-text";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { ToneBadge } from "@/components/domain/status-badge/tone-badge";
import { Button } from "@/components/ui/button";
import { formatMoney, formatNumber } from "@/lib/format";
import type { ComparisonRow, QuoteCells } from "@/lib/rfq/rfq-row";
import { AcceptQuoteDialog, type AcceptTarget } from "./accept-dialog";

export function QuotesTable({
  rows,
  quantity,
}: {
  rows: ComparisonRow[];
  /** The RFQ's quantity with its unit ("500 pak."), for the accept dialog. */
  quantity: string;
}) {
  const t = useTranslations("rfq.quotes");
  const [accepting, setAccepting] = useState<AcceptTarget | null>(null);

  /** A dash for a supplier without a quote, with the reason for screen readers. */
  const none = (
    // Only in the table: in stacked rows the „Bez ponude" badge says it once, not a dash per column.
    <span className={RESPONSIVE.table}>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{t("noValue")}</span>
    </span>
  );
  /** A quote cell's content, or the dash for a supplier that has not quoted. */
  const ofQuote = (
    row: ComparisonRow,
    render: (quote: QuoteCells) => ReactNode,
  ) => (row.quote ? render(row.quote) : none);

  const col = dataTableColumns<ComparisonRow>();
  const columns = col.columns([
    col.accessor("supplierName", {
      header: t("columns.supplier"),
      meta: { mobile: "title" },
    }),
    col.display({
      id: "price",
      header: t("columns.price"),
      cell: ({ row }) =>
        ofQuote(row.original, (quote) => (
          <>
            <MoneyText cents={BigInt(quote.unitPriceCents)} tabular />
            <span className="block text-xs text-muted-foreground">
              {t("total", { amount: formatMoney(BigInt(quote.grossCents)) })}
            </span>
          </>
        )),
      meta: { align: "end", mobile: "meta" },
    }),
    col.display({
      id: "vat",
      header: t("columns.vat"),
      cell: ({ row }) =>
        ofQuote(row.original, (quote) =>
          t("vatRate", { rate: formatNumber(quote.vatRateBps / 100) }),
        ),
      meta: { align: "end", mobile: "hidden", priority: "medium" },
    }),
    col.display({
      id: "leadTime",
      header: t("columns.leadTime"),
      cell: ({ row }) =>
        ofQuote(row.original, (quote) => (
          <>
            <StackedLabel>{t("columns.leadTime")}</StackedLabel>
            {t("leadTimeDays", { days: quote.leadTimeDays })}
          </>
        )),
      // Shown in stacked rows too: it is what the buyer compares, and it is nowhere else (D20-A1).
      meta: { align: "end", mobile: "meta", priority: "low" },
    }),
    col.display({
      id: "validUntil",
      header: t("columns.validUntil"),
      cell: ({ row }) =>
        ofQuote(row.original, (quote) => (
          <>
            <StackedLabel>{t("columns.validUntil")}</StackedLabel>
            {quote.validUntil}
          </>
        )),
      meta: { align: "end", mobile: "meta" },
    }),
    col.display({
      id: "state",
      header: t("columns.state"),
      cell: ({ row }) =>
        row.original.quote ? (
          <StatusBadge entity="rfqQuote" status={row.original.quote.state} />
        ) : (
          <ToneBadge tone="neutral">{t("noQuote")}</ToneBadge>
        ),
      meta: { mobile: "meta" },
    }),
  ]);

  return (
    <>
      <DataTable
        caption={t("caption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.supplierOrgId}
        rowLabel={(row) => row.supplierName}
        density="comfortable"
        rowAction={(row) => {
          const quote = row.quote;
          return quote && quote.acceptModes.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              aria-label={t("acceptLabel", { supplier: row.supplierName })}
              onClick={() =>
                setAccepting({ supplierName: row.supplierName, quote })
              }
            >
              {t("accept")}
            </Button>
          ) : null;
        }}
        // An RFQ always names at least one supplier; this is only the frame's fallback.
        empty={<EmptyState message={t("noValue")} />}
      />
      {accepting ? (
        // Mounted only while open: every opening starts from the default mode.
        <AcceptQuoteDialog
          target={accepting}
          quantity={quantity}
          onClose={() => setAccepting(null)}
        />
      ) : null}
    </>
  );
}
