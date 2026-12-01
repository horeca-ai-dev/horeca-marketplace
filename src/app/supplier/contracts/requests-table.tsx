"use client";

/**
 * The supplier's inbox of contract requests (D9-A3; matrix: agreement.accept / .reject — every supplier
 * member). Compact rows in the table's frame, newest first, server-side paging in the URL (`?page=`, the
 * history entry is replaced — DataTable).
 *
 * One visible action per row, "Prihvatite"; "Odbijte" is in the row's "⋯" menu (DESIGN.md → Tables). Both
 * open the decision dialog, which shows the buyer's note in full — the table cuts it to one line (rows stay 40 px) and
 * drops the column when it is narrow, so nothing is readable only on hover.
 */
import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { DecideDialog, type Decision } from "./decide-dialog";
import type { RequestRow } from "./to-view";

export function RequestsTable({
  rows,
  pagination,
}: {
  rows: RequestRow[];
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("agreements.inbox");
  const [target, setTarget] = useState<{
    request: RequestRow;
    decision: Decision;
  } | null>(null);

  const col = dataTableColumns<RequestRow>();
  const columns = col.columns([
    col.accessor("buyerName", {
      header: t("columns.buyer"),
      meta: { mobile: "title" },
    }),
    col.accessor("buyerNote", {
      header: t("columns.note"),
      cell: ({ getValue }) => {
        const note = getValue();
        return note ? (
          <span className="block max-w-[48ch] truncate">{note}</span>
        ) : (
          <span className="text-muted-foreground">{t("noNote")}</span>
        );
      },
      meta: { mobile: "meta", priority: "medium" },
    }),
    col.accessor("requestedDate", {
      header: t("columns.requested"),
      meta: { align: "end", mobile: "meta" },
    }),
  ]);

  return (
    <>
      <DataTable
        caption={t("caption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.buyerName}
        density="compact"
        rowAction={(row) => (
          <Button
            variant="ghost"
            onClick={() => setTarget({ request: row, decision: "accept" })}
          >
            {t("accept")}
          </Button>
        )}
        rowMenu={(row) => (
          <DropdownMenuItem
            onSelect={() => setTarget({ request: row, decision: "reject" })}
          >
            {t("reject")}
          </DropdownMenuItem>
        )}
        empty={
          <EmptyState
            message={t("empty")}
            action={
              <Button asChild>
                <Link href="/supplier/products">{t("emptyAction")}</Link>
              </Button>
            }
          />
        }
        pagination={pagination}
      />
      <DecideDialog target={target} onClose={() => setTarget(null)} />
    </>
  );
}
