"use client";

/**
 * "Svi uvozi" (D8-B5; matrix: csvImport.view): every import of the supplier, newest first — including the stuck ones
 * the domain marked `failed` (recoverStuckImports runs on every read) and the cancelled ones.
 *
 * Compact rows (supplier screen), server-side paging in the URL (`?page=`). A row opens the side panel (`?open=<id>`)
 * with its report, read-only: the actions live on the latest import above, so a view never has two green buttons.
 *
 * No imports yet: the next step is the "Novi uvoz" block above — a secondary link that moves the focus to its
 * heading (NEW_IMPORT_ID). A suspended supplier cannot upload, so they get the sentence without the link.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { SidePanel } from "@/components/domain/data-table/side-panel";
import { usePanelNavigation } from "@/components/domain/data-table/use-panel-navigation";
import { EmptyState } from "@/components/domain/empty-state";
import { ImportReport } from "@/components/domain/import-report";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import type { ImportView } from "@/lib/csv-import/view";
import { NEW_IMPORT_ID } from "./import-upload";

export function ImportsTable({
  rows,
  open,
  pagination,
  readOnly,
}: {
  rows: ImportView[];
  /** The import whose panel is open (`?open=`), if it is one of the supplier's. */
  open: ImportView | null;
  pagination: { page: number; pageSize: number; total: number };
  /** A suspended supplier: nothing can be uploaded, so the empty state offers no next step. */
  readOnly: boolean;
}) {
  const t = useTranslations("imports.history");
  const panel = usePanelNavigation();

  const col = dataTableColumns<ImportView>();
  const columns = col.columns([
    col.accessor("filename", {
      header: t("columns.file"),
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span className="break-words">{row.original.filename}</span>
          {row.original.category ? (
            <span className="text-xs font-normal text-muted-foreground">
              {row.original.category}
            </span>
          ) : null}
        </span>
      ),
      meta: { mobile: "title" },
    }),
    col.accessor("status", {
      header: t("columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="csvImport" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("totalRows", {
      header: t("columns.rows"),
      meta: { align: "end", mobile: "hidden", priority: "medium" },
    }),
    col.accessor("invalidRows", {
      header: t("columns.invalid"),
      meta: { align: "end", mobile: "hidden", priority: "medium" },
    }),
    col.accessor("uploadedDate", {
      header: t("columns.uploaded"),
      meta: { align: "end", mobile: "meta", priority: "low" },
    }),
  ]);

  return (
    <section
      aria-labelledby="import-history"
      className="flex flex-col gap-4 border-t border-border pt-8"
    >
      <h2 id="import-history" className="text-xl">
        {t("heading")}
      </h2>
      <DataTable
        caption={t("caption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.filename}
        density="compact"
        openable
        rowAction={(row) => (
          <Button asChild variant="ghost">
            <Link {...panel.linkProps(row.id)}>{t("open")}</Link>
          </Button>
        )}
        empty={
          <EmptyState
            message={t("empty")}
            action={
              readOnly ? undefined : (
                <Button asChild variant="secondary">
                  {/* In the page: the heading takes the focus (tabIndex -1), so the keyboard continues there. */}
                  <a href={`#${NEW_IMPORT_ID}`}>{t("emptyAction")}</a>
                </Button>
              )
            }
          />
        }
        pagination={pagination}
      />
      {open ? (
        <SidePanel title={open.filename} rowId={open.id}>
          <ImportReport view={open} />
        </SidePanel>
      ) : null}
    </section>
  );
}
