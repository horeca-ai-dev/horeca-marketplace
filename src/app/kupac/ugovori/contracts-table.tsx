"use client";

/**
 * The buyer's contracts (D12-A3; matrix: agreement.view — every buyer member, own organization's contracts only).
 *
 * - Comfortable rows (56 px, buyer screen), newest request first, server-side paging and the status filter in the
 *   URL. No sortable columns: `listAgreements` has a fixed order.
 * - "Rok plaćanja" is informational (stated by the supplier on acceptance); an empty cell shows a dash, with the
 *   reason for screen readers. Same for "Okončano".
 * - A row opens the side panel (`?open=<id>`), which shows both notes in full; the page renders the panel itself.
 * - An active contract has „Okončajte" in the row's "⋯" menu for the buyer's OWNER (`canEnd`; matrix: agreement.end),
 *   behind a confirmation (EndAgreementDialog). Members see no menu; the server checks again.
 * - As the table narrows, the end date goes first (`low`), then the term (`medium`); stacked rows below 768 px keep
 *   the supplier, the status and the request date.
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
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";

/** A dash for an empty cell, with the reason for screen readers. */
function Dash({ reason }: { reason: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{reason}</span>
    </>
  );
}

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
  const t = useTranslations("agreements.list");
  const panel = usePanelNavigation();
  const resetHref = useResetFilterHref();
  const [ending, setEnding] = useState<EndTarget | null>(null);

  const col = dataTableColumns<ContractRow>();
  const columns = col.columns([
    col.accessor("supplierName", {
      header: t("columns.supplier"),
      meta: { mobile: "title" },
    }),
    col.accessor("status", {
      header: t("columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="contract" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("paymentTermDays", {
      header: t("columns.term"),
      cell: ({ getValue }) => {
        const days = getValue();
        return days === null ? (
          <Dash reason={t("noTerm")} />
        ) : (
          t("termDays", { days })
        );
      },
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("requestedDate", {
      header: t("columns.requested"),
      meta: { align: "end", mobile: "meta" },
    }),
    col.accessor("endedDate", {
      header: t("columns.ended"),
      cell: ({ getValue }) => getValue() ?? <Dash reason={t("notEnded")} />,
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
      message={t("empty.buyerNone")}
      action={
        <Button asChild variant="secondary">
          <Link href={CATALOGUE_HREF}>{t("empty.buyerNoneAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <>
      <DataTable
        caption={t("buyerCaption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.supplierName}
        density="comfortable"
        openable
        rowAction={(row) => (
          <Button asChild variant="ghost">
            <Link {...panel.linkProps(row.id)}>{t("open")}</Link>
          </Button>
        )}
        rowMenu={(row) =>
          canEnd && row.status === "active" ? (
            <DropdownMenuItem
              onSelect={() =>
                setEnding({ agreementId: row.id, name: row.supplierName })
              }
            >
              {t("end")}
            </DropdownMenuItem>
          ) : null
        }
        empty={empty}
        pagination={pagination}
      />
      <EndAgreementDialog
        target={ending}
        side="buyer"
        onClose={() => setEnding(null)}
      />
    </>
  );
}
