"use client";

/**
 * DataTable (DESIGN.md → Operations mode, "Tables"; Components, "DataTable").
 *
 * - Rows 56 px (`comfortable`, buyer) or 40 px (`compact`, supplier / admin); header on `--surface`,
 *   sticky inside the scroll wrapper; 1 px row separators, hover `--surface`, open row `--selected`.
 * - One frame (`TABLE_FRAME`: 1 px border, 6 px radius, no shadow) holds the table, the stacked rows
 *   on mobile, the footer bar ("1–25 od 61" + page buttons) — and the empty state, so a table looks
 *   the same whether it has rows or not. PageSkeleton draws the same frame while the page loads.
 * - Amount columns: `meta.align = "end"` and a <MoneyText tabular /> cell. Every `end` column (dates,
 *   quantities too) gets tabular figures here, and so does a left-aligned column of digits marked
 *   `meta.numeric` (a tax ID) — `figureClass`, columns.ts. Cells never write `tabular-nums` themselves.
 * - Sort, page and the open row are links that change the URL (table-url.ts); the Server Component
 *   page reads them, queries, and passes the rows back in. No client-side fetching or sorting. Sort
 *   and page links REPLACE the history entry (`TABLE_LINK`): one Back leaves the page.
 * - Opening a row: the title cell is a real link (Tab + Enter), and a click anywhere on the row does
 *   the same. The page renders the detail in a <SidePanel> when `?open=` is set. Opening pushes ONE
 *   history entry (Back closes the panel), switching rows replaces it (use-panel-navigation.ts).
 * - Or `rowHref`: the row opens its own PAGE instead (a long form does not belong in a panel —
 *   DESIGN.md "no modals for long forms"). Same title link and row click, just a plain navigation.
 * - One visible text action per row (`rowAction`) and the rest in a "⋯" menu (`rowMenu`, a list of
 *   DropdownMenuItems) whose accessible name includes the row (`rowLabel`).
 * - `loading`: skeleton rows of the same height. No rows: the designed `empty` state instead.
 * - Responsive by the table's OWN width (CSS container queries on the frame), not the viewport's: a
 *   table next to the supplier sidebar is narrower than the screen. As the frame narrows:
 *     1. `meta.priority: "low"` columns go (below 1024 px), then `"medium"` ones (below 896 px);
 *     2. below 768 px: stacked rows — title, then the `meta.mobile` columns, then the row action;
 *     3. only if the remaining columns still do not fit, the wrapper scrolls sideways (last resort).
 */
import { useTable, type RowData } from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Ellipsis,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { MouseEvent, ReactNode } from "react";
import {
  ROW_HEIGHT,
  TABLE_FOOTER,
  TABLE_FRAME,
  type Density,
} from "@/components/domain/page-skeleton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  dataTableFeatures,
  figureClass,
  type DataTableColumn,
  type DataTableColumnMeta,
} from "./columns";
import {
  TABLE_LINK,
  pageHref,
  pageRange,
  readSort,
  sortHref,
} from "./table-url";
import { usePanelNavigation } from "./use-panel-navigation";

export type DataTableProps<TData extends RowData> = {
  /** Names the table for screen readers (rendered as a visually hidden caption). */
  caption: string;
  columns: ReadonlyArray<DataTableColumn<TData>>;
  data: TData[];
  getRowId: (row: TData) => string;
  /** Short name of a row for accessible names ("Još radnji: Kafa Espresso 1 kg"). */
  rowLabel: (row: TData) => string;
  density?: Density;
  /** Rows open in a side panel through `?open=<id>`. */
  openable?: boolean;
  /** Rows open this page instead (a detail too long for the side panel). Not together with `openable`. */
  rowHref?: (row: TData) => string;
  rowAction?: (row: TData) => ReactNode;
  /** The row's "⋯" menu items; null / undefined = no menu for this row. */
  rowMenu?: (row: TData) => ReactNode;
  loading?: boolean;
  /** Shown inside the frame instead of the table when there are no rows (an <EmptyState>). */
  empty: ReactNode;
  /** Server-side paging: the current page (1-based), the page size and how many rows there are in all. */
  pagination?: { page: number; pageSize: number; total: number };
};

const SKELETON_ROWS = 5;

/**
 * The responsive steps, as container-query classes on the frame's width (`@container` on the frame).
 * Written out in full: Tailwind only generates classes it can read as whole strings.
 *
 *   ≥ 1024 px  every column          896–1023 px  without `low`
 *   768–895 px without `low`, `medium`           < 768 px     stacked rows
 *
 * Exported for a cell that must differ between the two layouts (the ledger's amount: in stacked rows there is no
 * column header, so the cell names its own direction — `RESPONSIVE.stacked` / `RESPONSIVE.table` inside the cell).
 */
export const RESPONSIVE = {
  /** The table itself: from 768 px of frame width. */
  table: "hidden @min-[48rem]:block",
  /** The stacked rows: below that. */
  stacked: "@min-[48rem]:hidden",
  /** Inside a cell: shown only while the `low` columns are hidden (a note that moves under the row's title). */
  withoutLow: "@min-[64rem]:hidden",
  /** A cell of a column with this priority. */
  cell: {
    high: undefined,
    medium: "hidden @min-[56rem]:table-cell",
    low: "hidden @min-[64rem]:table-cell",
  },
} as const;

const priorityClass = (meta: DataTableColumnMeta) =>
  RESPONSIVE.cell[meta.priority ?? "high"];

/**
 * A column's name before its value in stacked rows, where there are no column headers: a bare date or count
 * says nothing there („Rok za ponude: 12.12.2026."). Put it first in the cell; the table itself never shows it.
 */
export function StackedLabel({ children }: { children: ReactNode }) {
  return (
    <span className={cn(RESPONSIVE.stacked, "text-muted-foreground")}>
      {children}:{" "}
    </span>
  );
}

function metaOf(column: { columnDef: { meta?: DataTableColumnMeta } }) {
  return column.columnDef.meta ?? {};
}

/** A click on a link, button or menu inside the row must not also open the row. */
function isInteractive(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest("a, button, [role=menuitem], input, select, textarea") !==
      null
  );
}

export function DataTable<TData extends RowData>({
  caption,
  columns,
  data,
  getRowId,
  rowLabel,
  density = "compact",
  openable = false,
  rowHref,
  rowAction,
  rowMenu,
  loading = false,
  empty,
  pagination,
}: DataTableProps<TData>) {
  const t = useTranslations("table");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const sort = readSort(query);
  // Opening a row pushes one history entry; switching rows replaces it (use-panel-navigation.ts).
  const panel = usePanelNavigation();
  const openId = panel.openId;

  const table = useTable({
    features: dataTableFeatures,
    columns,
    data,
    getRowId: (row) => getRowId(row),
  });

  const leafColumns = table.getAllLeafColumns();
  const titleColumnId =
    leafColumns.find((c) => metaOf(c).mobile === "title")?.id ??
    leafColumns[0]?.id;
  const hasActions = Boolean(rowAction || rowMenu);
  const rows = table.getRowModel().rows;

  if (!loading && rows.length === 0)
    return (
      <div data-slot="data-table" className={TABLE_FRAME}>
        {empty}
      </div>
    );
  const range = pagination
    ? pageRange(pagination.page, pagination.pageSize, pagination.total)
    : null;

  const onRowClick = (event: MouseEvent, row: TData, id: string) => {
    if (isInteractive(event.target)) return;
    if (rowHref) router.push(rowHref(row));
    else if (openable) panel.open(id);
  };
  const clickable = openable || Boolean(rowHref);

  const menu = (row: TData) => {
    // A row with no menu items (e.g. an archived record) gets no "⋯" button at all.
    const items = rowMenu?.(row);
    return items ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("moreActions", { row: rowLabel(row) })}
            className="shrink-0 text-foreground"
          >
            <Icon icon={Ellipsis} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{items}</DropdownMenuContent>
      </DropdownMenu>
    ) : null;
  };

  const actions = (row: TData) => (
    <div className="flex items-center justify-end gap-1">
      {rowAction?.(row)}
      {menu(row)}
    </div>
  );

  /** The title cell's content, made the row's link when rows open. */
  const titleLink = (row: TData, id: string, content: ReactNode) =>
    rowHref ? (
      <Link
        href={rowHref(row)}
        data-row-link={id}
        className="rounded-md font-medium text-foreground underline-offset-4 hover:underline"
      >
        {content}
      </Link>
    ) : openable ? (
      <Link
        {...panel.linkProps(id)}
        data-row-link={id}
        className="rounded-md font-medium text-foreground underline-offset-4 hover:underline"
      >
        {content}
      </Link>
    ) : (
      content
    );

  return (
    <div
      data-slot="data-table"
      aria-busy={loading || undefined}
      // The container whose width the RESPONSIVE classes below ask about.
      className={cn(TABLE_FRAME, "@container")}
    >
      {loading ? <span className="sr-only">{tCommon("loading")}</span> : null}

      {/* A frame of 768 px or more: the table. The wrapper scrolls down, so the sticky header stays in
          view — and sideways only if the columns left after RESPONSIVE still do not fit. */}
      <Table
        wrapperClassName={cn("max-h-[calc(100dvh-12rem)]", RESPONSIVE.table)}
        className="min-w-full"
      >
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="border-b-0">
              {group.headers.map((header) => {
                const meta = metaOf(header.column);
                const active = sort && meta.sortKey === sort.key ? sort : null;
                return (
                  <TableHead
                    key={header.id}
                    aria-sort={
                      meta.sortKey
                        ? active
                          ? active.dir === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                        : undefined
                    }
                    className={cn(
                      meta.align === "end" && "text-right",
                      priorityClass(meta),
                    )}
                  >
                    {header.isPlaceholder ? null : meta.sortKey ? (
                      <Link
                        href={sortHref(pathname, query, meta.sortKey)}
                        {...TABLE_LINK}
                        className={cn(
                          // align-middle: in a reversed row the icon would set the baseline.
                          "inline-flex items-center gap-1 rounded-md align-middle hover:text-primary",
                          meta.align === "end" && "flex-row-reverse",
                        )}
                      >
                        <table.FlexRender header={header} />
                        <Icon
                          icon={
                            active
                              ? active.dir === "asc"
                                ? ArrowUp
                                : ArrowDown
                              : ChevronsUpDown
                          }
                          size={16}
                          className={
                            active ? "text-primary" : "text-muted-foreground"
                          }
                        />
                      </Link>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
              {hasActions ? (
                <TableHead className="text-right">
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              ) : null}
            </TableRow>
          ))}
        </TableHeader>
        {/* The last row's line would double the footer's (or the frame's) border. */}
        <TableBody className="[&>tr:last-child>td]:border-b-0">
          {loading
            ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <TableRow key={i} className={ROW_HEIGHT[density]}>
                  {leafColumns.map((c) => (
                    <TableCell key={c.id} className={priorityClass(metaOf(c))}>
                      <Skeleton className="h-4 w-full" />
                    </TableCell>
                  ))}
                  {hasActions ? <TableCell /> : null}
                </TableRow>
              ))
            : rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.id === openId ? "selected" : undefined}
                  onClick={(e) => onRowClick(e, row.original, row.id)}
                  className={cn(
                    ROW_HEIGHT[density],
                    "hover:bg-surface data-[state=selected]:bg-selected",
                    clickable && "cursor-pointer",
                  )}
                >
                  {row.getAllCells().map((cell) => {
                    const meta = metaOf(cell.column);
                    const content = <table.FlexRender cell={cell} />;
                    return (
                      <TableCell
                        key={cell.id}
                        // Amounts, quantities, dates, numbers: tabular figures (DESIGN.md).
                        className={cn(figureClass(meta), priorityClass(meta))}
                      >
                        {cell.column.id === titleColumnId
                          ? titleLink(row.original, row.id, content)
                          : content}
                      </TableCell>
                    );
                  })}
                  {hasActions ? (
                    <TableCell className="w-px whitespace-nowrap">
                      {actions(row.original)}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
        </TableBody>
      </Table>

      {/* A narrower frame: stacked rows. Same data, one list item per row. */}
      <ul aria-label={caption} className={RESPONSIVE.stacked}>
        {loading
          ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
              <li
                key={i}
                className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0"
              >
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-6 w-1/2" />
              </li>
            ))
          : rows.map((row) => {
              const cells = row.getAllCells();
              const title = cells.find((c) => c.column.id === titleColumnId);
              const visibleAction = rowAction?.(row.original);
              const metaCells = cells.filter(
                (c) =>
                  c.column.id !== titleColumnId &&
                  metaOf(c.column).mobile === "meta",
              );
              return (
                <li
                  key={row.id}
                  data-state={row.id === openId ? "selected" : undefined}
                  onClick={(e) => onRowClick(e, row.original, row.id)}
                  className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0 data-[state=selected]:bg-selected"
                >
                  {/* Title line, with the "⋯" menu at its end so a row without a visible action stays two lines. */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 pt-2 text-base">
                      {title
                        ? titleLink(
                            row.original,
                            row.id,
                            <table.FlexRender cell={title} />,
                          )
                        : null}
                    </div>
                    {menu(row.original)}
                  </div>
                  {metaCells.length ? (
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                      {metaCells.map((cell) => (
                        <div key={cell.id}>
                          <table.FlexRender cell={cell} />
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {visibleAction ? <div>{visibleAction}</div> : null}
                </li>
              );
            })}
      </ul>

      {range && !loading ? (
        <nav aria-label={t("pagination")} className={TABLE_FOOTER}>
          <p className="text-muted-foreground">
            {t("range", { from: range.from, to: range.to, total: range.total })}
          </p>
          {range.pageCount > 1 ? (
            <div className="flex gap-2">
              <PageLink
                href={pageHref(pathname, query, pagination!.page - 1)}
                disabled={pagination!.page <= 1}
                label={t("previous")}
                icon={ChevronLeft}
              />
              <PageLink
                href={pageHref(pathname, query, pagination!.page + 1)}
                disabled={pagination!.page >= range.pageCount}
                label={t("next")}
                icon={ChevronRight}
                iconEnd
              />
            </div>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

function PageLink({
  href,
  disabled,
  label,
  icon,
  iconEnd = false,
}: {
  href: string;
  disabled: boolean;
  label: string;
  icon: LucideIcon;
  iconEnd?: boolean;
}) {
  const content = (
    <>
      {iconEnd ? null : <Icon icon={icon} size={16} />}
      {label}
      {iconEnd ? <Icon icon={icon} size={16} /> : null}
    </>
  );
  // A disabled link is not a link: render an inert button (the range next to it says why).
  if (disabled)
    return (
      <Button disabled aria-disabled="true">
        {content}
      </Button>
    );
  return (
    <Button asChild>
      <Link href={href} {...TABLE_LINK}>
        {content}
      </Link>
    </Button>
  );
}
