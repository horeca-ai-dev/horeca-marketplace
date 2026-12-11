/**
 * Column definitions for DataTable (TanStack Table v9, core features only — sorting and paging happen
 * on the server through URL links, so no client row models are registered).
 *
 * Columns contain render functions, so they are defined in a Client Component module next to the
 * screen's table (e.g. `products-table.tsx`), never passed from a Server Component:
 *
 *   const col = dataTableColumns<ProductRow>();
 *   const columns = col.columns([
 *     col.accessor("name", { header: t("name"), meta: { mobile: "title", sortKey: "name" } }),
 *     col.accessor("status", { header: t("status"), cell: (c) => <StatusBadge entity="product" status={c.getValue()} />, meta: { mobile: "meta" } }),
 *     col.accessor("priceNetCents", { header: t("price"), cell: (c) => <MoneyText cents={c.getValue()} tabular />, meta: { align: "end", mobile: "meta" } }),
 *   ]);
 */
import {
  createColumnHelper,
  metaHelper,
  tableFeatures,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";

export type DataTableColumnMeta = {
  /** "end" for amounts, quantities, dates and numbers (DESIGN.md: right-aligned in a column). */
  align?: "start" | "end";
  /**
   * Tabular figures WITHOUT the right alignment: a column of digits that is not an amount (a tax ID, a date that
   * stays on the left). An `end` column is tabular already and does not need it.
   */
  numeric?: boolean;
  /** The `sort` URL value; set it to make the header a sort link. The page allow-lists these keys. */
  sortKey?: string;
  /**
   * How long the column stays when the TABLE gets narrower (its own width, not the screen's — see
   * RESPONSIVE in data-table.tsx). `high` (default): always shown. `medium`: hidden below 896 px.
   * `low`: hidden below 1024 px — the first to go. Give `low` to what the row can do without (a date
   * of change, a category) so the table never has to scroll sideways.
   */
  priority?: "high" | "medium" | "low";
  /**
   * In a narrow table (below 768 px of its own width) the table becomes stacked rows: `title` is the first line (and the link that opens the
   * row — one column), `meta` columns share the second line, `hidden` ones are left out. Default: hidden.
   */
  mobile?: "title" | "meta" | "hidden";
};

/**
 * The figure classes of a table cell (DESIGN.md → Typography, "Figures"): values that stack in a column get
 * tabular figures here, so a cell never writes `tabular-nums` itself. `end` also right-aligns.
 */
export function figureClass(
  meta: Pick<DataTableColumnMeta, "align" | "numeric">,
): string | undefined {
  if (meta.align === "end") return "text-right tabular-nums";
  return meta.numeric ? "tabular-nums" : undefined;
}

export const dataTableFeatures = tableFeatures({
  columnMeta: metaHelper<DataTableColumnMeta>(),
});

export type DataTableFeatures = typeof dataTableFeatures;

export function dataTableColumns<TData extends RowData>() {
  return createColumnHelper<DataTableFeatures, TData>();
}

export type DataTableColumn<TData extends RowData> = ColumnDef<
  DataTableFeatures,
  TData,
  // Each column has its own value type; the table only needs the common shape.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any
>;
