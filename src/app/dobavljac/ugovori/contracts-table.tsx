"use client";

/**
 * The supplier's contracts (D9-A3 inbox, D12-A3 list; matrix: agreement.view, .accept, .reject — every supplier
 * member, own contracts only). Compact rows in the table's frame, newest request first, the status filter and
 * server-side paging in the URL (the history entry is replaced — DataTable, table-url.ts).
 *
 * The inbox lives in this list: a `requested` row keeps its one visible action, "Prihvatite", with "Odbijte" in the
 * row's "⋯" menu (DESIGN.md → Tables; ContractStatus: "the one next action for the viewer"). Both open the decision
 * dialog. Every other row's action is "Detalji"; an active row has „Okončajte" in its menu for the supplier's OWNER
 * (`canEnd`; matrix: agreement.end), behind a confirmation (EndAgreementDialog). Every row opens the side panel (`?open=<id>`), which shows both
 * notes in full — the table cuts the buyer's note to one line (rows stay 40 px) and drops the column when it is
 * narrow, so nothing is readable only on hover.
 *
 * As the table narrows, the end date goes first (`low`), then the note (`medium`); stacked rows below 768 px keep the
 * buyer, the status, the note and the request date.
 */
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  EndAgreementDialog,
  type EndTarget,
} from "@/components/domain/agreements/end-agreement-dialog";
import { useResetFilterHref } from "@/components/domain/agreements/contracts-toolbar";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { TABLE_LINK } from "@/components/domain/data-table/table-url";
import { usePanelNavigation } from "@/components/domain/data-table/use-panel-navigation";
import { EmptyState } from "@/components/domain/empty-state";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { ContractRow } from "@/lib/agreements/contract-row";
import { DecideDialog, type Decision } from "./decide-dialog";

const PRODUCTS_HREF = "/dobavljac/proizvodi";

export function ContractsTable({
  rows,
  filtered,
  canEnd,
  pagination,
}: {
  rows: ContractRow[];
  filtered: boolean;
  /** May the actor end a contract (agreement.end: the owner)? */
  canEnd: boolean;
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("agreements");
  const panel = usePanelNavigation();
  const resetHref = useResetFilterHref();
  const [target, setTarget] = useState<{
    request: ContractRow;
    decision: Decision;
  } | null>(null);
  const [ending, setEnding] = useState<EndTarget | null>(null);

  const col = dataTableColumns<ContractRow>();
  const columns = col.columns([
    col.accessor("buyerName", {
      header: t("list.columns.buyer"),
      meta: { mobile: "title" },
    }),
    col.accessor("status", {
      header: t("list.columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="contract" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("buyerNote", {
      header: t("inbox.columns.note"),
      cell: ({ getValue }) => {
        const note = getValue();
        return note ? (
          <span className="block max-w-[48ch] truncate">{note}</span>
        ) : (
          <span className="text-muted-foreground">{t("inbox.noNote")}</span>
        );
      },
      // Not in stacked rows: a 48-character line does not fit a phone, and the panel shows the note in full.
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("requestedDate", {
      header: t("list.columns.requested"),
      meta: { align: "end", mobile: "meta" },
    }),
    col.accessor("endedDate", {
      header: t("list.columns.ended"),
      cell: ({ getValue }) =>
        getValue() ?? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">{t("list.notEnded")}</span>
          </>
        ),
      meta: { align: "end", mobile: "hidden", priority: "low" },
    }),
  ]);

  const empty = filtered ? (
    <EmptyState
      message={t("list.empty.noResults")}
      action={
        <Button asChild variant="secondary">
          <Link href={resetHref} {...TABLE_LINK}>
            {t("list.filters.reset")}
          </Link>
        </Button>
      }
    />
  ) : (
    <EmptyState
      message={t("list.empty.supplierNone")}
      action={
        <Button asChild>
          <Link href={PRODUCTS_HREF}>{t("inbox.emptyAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <>
      <DataTable
        caption={t("list.supplierCaption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.buyerName}
        density="compact"
        openable
        rowAction={(row) =>
          row.status === "requested" ? (
            <Button
              variant="ghost"
              onClick={() => setTarget({ request: row, decision: "accept" })}
            >
              {t("inbox.accept")}
            </Button>
          ) : (
            <Button asChild variant="ghost">
              <Link {...panel.linkProps(row.id)}>{t("list.open")}</Link>
            </Button>
          )
        }
        rowMenu={(row) => {
          if (row.status === "requested")
            return (
              <DropdownMenuItem
                onSelect={() => setTarget({ request: row, decision: "reject" })}
              >
                {t("inbox.reject")}
              </DropdownMenuItem>
            );
          if (row.status === "active" && canEnd)
            return (
              <DropdownMenuItem
                onSelect={() =>
                  setEnding({ agreementId: row.id, name: row.buyerName })
                }
              >
                {t("list.end")}
              </DropdownMenuItem>
            );
          return null;
        }}
        empty={empty}
        pagination={pagination}
      />
      <DecideDialog target={target} onClose={() => setTarget(null)} />
      <EndAgreementDialog
        target={ending}
        side="supplier"
        onClose={() => setEnding(null)}
      />
    </>
  );
}
