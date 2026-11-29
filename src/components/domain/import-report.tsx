"use client";

/**
 * ImportReport (DESIGN.md → Components): one CSV import as the supplier reads it — the file, its status, what the
 * status means in one sentence, the counts, the per-row errors and the error CSV. The actions (confirm, cancel) are
 * the caller's `actions`: the latest import has them, an old one opened in the side panel does not.
 *
 * - Counts: before the import (validated) — rows in the file / valid / with errors; after it (completed) — added /
 *   changed / not imported. While the worker is still reading the file there are no counts to show yet.
 * - Errors: a compact DataTable of the first REPORT_SHOWN lines (row, column, message; "Cijeli red" when the problem
 *   is not one cell). Row numbers count like a spreadsheet: the header is row 1. The full list is the error CSV.
 * - The messages are already in Montenegrin: the worker writes them with the CSV translator.
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import {
  hasErrorFile,
  REPORT_SHOWN,
  type ImportView,
} from "@/lib/csv-import/view";
import type { CsvIssue } from "@/lib/schemas/csv-import";

type IssueRow = CsvIssue & { key: string };

export function ImportReport({
  view,
  actions,
}: {
  view: ImportView;
  /** Buttons under the counts (the one primary action of the view lives here). */
  actions?: ReactNode;
}) {
  const t = useTranslations("imports.report");

  const state =
    view.status === "validated" && view.validRows === 0
      ? t("state.validatedNone")
      : t(`state.${view.status}`);

  const counts: [string, number][] =
    view.status === "completed"
      ? [
          [t("counts.created"), view.createdCount],
          [t("counts.updated"), view.updatedCount],
          [t("counts.skipped"), view.invalidRows],
        ]
      : view.status !== "failed" && view.totalRows > 0
        ? [
            [t("counts.total"), view.totalRows],
            [t("counts.valid"), view.validRows],
            [t("counts.invalid"), view.invalidRows],
          ]
        : [];

  const col = dataTableColumns<IssueRow>();
  const columns = col.columns([
    col.accessor("row", {
      header: t("issues.row"),
      cell: ({ getValue }) => t("issues.rowLabel", { row: getValue() }),
      meta: { mobile: "title" },
    }),
    col.accessor("column", {
      header: t("issues.column"),
      cell: ({ getValue }) => getValue() || t("issues.wholeRow"),
      meta: { mobile: "meta" },
    }),
    col.accessor("message", {
      header: t("issues.message"),
      meta: { mobile: "meta" },
    }),
  ]);
  const rows: IssueRow[] = view.issues.map((issue, i) => ({
    ...issue,
    key: `${issue.row}:${issue.column}:${i}`,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 font-semibold break-words">{view.filename}</p>
          <StatusBadge entity="csvImport" status={view.status} />
        </div>
        <p className="text-sm text-muted-foreground">
          {view.category ?? t("unknownCategory")} ·{" "}
          {t("uploaded", { date: view.uploadedDate, time: view.uploadedTime })}
        </p>
      </div>

      {/* Announces the status sentence as the polling page moves it on. */}
      <div aria-live="polite" className="flex flex-col gap-1">
        <p className="max-w-[70ch]">{state}</p>
        {view.status === "failed" && view.errorMessage ? (
          <p className="max-w-[70ch] text-sm text-negative-text">
            {view.errorMessage}
          </p>
        ) : null}
      </div>

      {counts.length > 0 ? (
        <dl
          aria-label={t("counts.label")}
          className="grid max-w-xl grid-cols-3 gap-4"
        >
          {counts.map(([label, value]) => (
            <div key={label} className="flex flex-col gap-0.5">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-xl tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}

      {view.issueCount > 0 ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">{t("issues.heading")}</h3>
            {hasErrorFile(view) ? (
              <Button asChild variant="secondary">
                {/* A route handler's file: a plain download, not a client-side navigation. */}
                <a
                  href={`/api/csv-imports/${encodeURIComponent(view.id)}/errors`}
                  download
                >
                  {t("downloadErrors")}
                </a>
              </Button>
            ) : null}
          </div>
          {view.issueCount > REPORT_SHOWN ? (
            <p className="text-sm text-muted-foreground">
              {t("issues.truncated", {
                shown: REPORT_SHOWN,
                total: view.issueCount,
              })}
            </p>
          ) : null}
          <DataTable
            caption={t("issues.caption", { file: view.filename })}
            columns={columns}
            data={rows}
            getRowId={(row) => row.key}
            rowLabel={(row) => t("issues.rowLabel", { row: row.row })}
            density="compact"
            empty={null}
          />
        </section>
      ) : null}
    </div>
  );
}
