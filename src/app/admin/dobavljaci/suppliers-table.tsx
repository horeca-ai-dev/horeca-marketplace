"use client";

/**
 * The admin's supplier list (D16-A0; matrix: supplier.list — the platform only).
 *
 * - Compact rows (admin screen), by legal name (`listSuppliers`' fixed order — no sortable columns), paged in the
 *   URL; the footer's page links replace the history entry (DESIGN.md).
 * - Rows are not links and open nothing: the table shows everything the read answers. A supplier's money is on the
 *   commission screen.
 * - As the table narrows, "Grad" goes first (`low`), then the contact e-mail (`medium`). Stacked rows (< 768 px):
 *   the name, then tax ID and status.
 * - With rows there is no button here: the view's one green button ("Kreirajte dobavljača") is in the page header.
 *   With no suppliers at all the empty state has it instead (the page leaves it out of the header then), so the
 *   next step is where the reader is looking and the view still has one green button.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import { ADMIN_NEW_SUPPLIER_PATH } from "@/lib/admin/suppliers";
import type { SupplierListRow } from "@/lib/schemas/supplier";

/** A row as the table shows it: `created` is the date, already formatted by the page. */
export type SupplierRowView = SupplierListRow & { created: string };

export function SuppliersTable({
  rows,
  pagination,
}: {
  rows: SupplierRowView[];
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations("adminSuppliers.table");
  const tSuppliers = useTranslations("adminSuppliers");

  const col = dataTableColumns<SupplierRowView>();
  const columns = col.columns([
    col.accessor("legalName", {
      header: t("columns.supplier"),
      meta: { mobile: "title" },
    }),
    col.accessor("taxId", {
      header: t("columns.taxId"),
      meta: { mobile: "meta", numeric: true },
    }),
    col.accessor("city", {
      header: t("columns.city"),
      // In stacked rows too: rows open nothing, so what is hidden there cannot be read anywhere (D20-A1).
      meta: { mobile: "meta", priority: "low" },
    }),
    col.accessor("contactEmail", {
      header: t("columns.contactEmail"),
      cell: ({ getValue }) => <span className="break-all">{getValue()}</span>,
      meta: { mobile: "meta", priority: "medium" },
    }),
    col.accessor("status", {
      header: t("columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="supplier" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("created", {
      header: t("columns.created"),
      meta: { mobile: "hidden", numeric: true },
    }),
  ]);

  return (
    <DataTable
      caption={t("caption")}
      columns={columns}
      data={rows}
      getRowId={(row) => row.supplierId}
      rowLabel={(row) => row.legalName}
      density="compact"
      empty={
        <EmptyState
          message={t("empty")}
          action={
            <Button asChild variant="primary">
              <Link href={ADMIN_NEW_SUPPLIER_PATH}>{tSuppliers("create")}</Link>
            </Button>
          }
        />
      }
      pagination={pagination}
    />
  );
}
