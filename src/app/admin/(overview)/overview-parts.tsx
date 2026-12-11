/**
 * The building blocks of the admin's overview (/admin, D13-A2), shared by page.tsx and loading.tsx so the two cannot
 * drift apart: a section (H2, one line under it, a framed short table, one line of links) and that table.
 *
 * No layout shift (DESIGN.md → Skeletons): every list shows at most OVERVIEW_ROWS rows and its frame ALWAYS has the
 * height of the header plus OVERVIEW_ROWS compact rows — full, shorter, empty (the empty state is centred inside the
 * frame) or loading. For that the short table stays a table at every width: columns marked `medium` / `low` go as
 * its frame narrows (the DataTable's steps), but it never becomes stacked rows, whose height depends on the content.
 *
 * Read-only and without client code: a row's first cell is a plain link where the row leads somewhere.
 */
import type { ReactNode } from "react";
import { EmptyState } from "@/components/domain/empty-state";
import {
  LINK_LINE,
  ROW_HEIGHT,
  TABLE_FRAME,
} from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { OVERVIEW_ROWS } from "@/lib/admin/overview";
import { cn } from "@/lib/utils";
import { TEXT_LINK } from "@/components/domain/text-link";

/**
 * The DataTable's column steps, on the frame's own width (container queries). Repeated here because data-table.tsx
 * is a client module: a Server Component cannot read its constants.
 */
const PRIORITY = {
  medium: "hidden @min-[56rem]:table-cell",
  low: "hidden @min-[64rem]:table-cell",
} as const;

/** Sections are 32 px apart (DESIGN.md → Spacing). */
const SECTION = "mb-8";
const LEAD = "mt-1 text-sm text-muted-foreground";
const FOOT = "mt-3 text-sm";

/** A text link in the page flow. */
export const OVERVIEW_LINK = TEXT_LINK;
/** The link in a row's first cell (the DataTable's title link). */
// As high as its row (the line height), so a finger has the whole row's height to hit — the row itself is not clickable.
export const OVERVIEW_ROW_LINK =
  "inline-block rounded-md leading-(--row-h-compact) font-medium text-foreground underline-offset-4 hover:underline";
/** A name in a cell: one line, cut with an ellipsis — a wrapped name would make its row taller. */
export const OVERVIEW_NAME = "block max-w-72 truncate";

/**
 * The frame's fixed height: the header (40 px) + OVERVIEW_ROWS compact rows + its own two 1 px borders. Written out
 * (5 = OVERVIEW_ROWS): Tailwind only generates classes it can read as whole strings.
 */
const FRAME = cn(
  TABLE_FRAME,
  "@container min-h-[calc(2.5rem+5*var(--row-h-compact)+2px)]",
);

export function OverviewSection({
  id,
  title,
  lead,
  foot,
  children,
}: {
  /** For `aria-labelledby`: unique on the page. */
  id: string;
  title: string;
  /** The line under the heading. */
  lead: ReactNode;
  /** The line of links under the table; a section without one leaves it out (also in the skeleton). */
  foot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={SECTION}>
      <h2 id={id} className="text-xl">
        {title}
      </h2>
      <div className={LEAD}>{lead}</div>
      <div className="mt-4">{children}</div>
      {foot ? <p className={FOOT}>{foot}</p> : null}
    </section>
  );
}

export type OverviewColumn = {
  header: string;
  /** Amounts and dates: right-aligned, tabular figures. */
  align?: "end";
  /** Leaves as the frame narrows: `low` below 1024 px, `medium` below 896 px. */
  priority?: "medium" | "low";
  /**
   * A column of names (OVERVIEW_NAME): in a narrow frame it takes what the other columns leave and its names are cut
   * there — without this a cut name still asks for its full width and the table scrolls sideways on a phone.
   */
  name?: boolean;
};

export type OverviewRow = { id: string; cells: ReactNode[] };

export function OverviewTable({
  caption,
  columns,
  rows,
  empty,
}: {
  /** The table's accessible name. */
  caption: string;
  columns: readonly OverviewColumn[];
  /** At most OVERVIEW_ROWS; one cell per column. */
  rows: readonly OverviewRow[];
  /** What the frame says when there are no rows. */
  empty: string;
}) {
  if (rows.length === 0) {
    return (
      <div className={cn(FRAME, "flex items-center justify-center")}>
        <EmptyState message={empty} />
      </div>
    );
  }
  const cellClass = (column: OverviewColumn) =>
    cn(
      column.align === "end" && "text-right tabular-nums",
      column.priority && PRIORITY[column.priority],
      column.name && "@max-[48rem]:w-full @max-[48rem]:max-w-0",
      // A narrow frame (a phone): less side padding, so three columns fit 328 px.
      "@max-[48rem]:px-2",
    );
  return (
    <div className={FRAME}>
      <Table className="min-w-full">
        <caption className="sr-only">{caption}</caption>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead
                key={column.header}
                // A two-word amount header wraps in a narrow frame (two 20 px lines = the header's 40 px).
                className={cn(
                  cellClass(column),
                  "@max-[48rem]:whitespace-normal",
                )}
              >
                {column.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        {/* The fifth row's line would double the frame's border; a shorter list keeps its last line. */}
        <TableBody className="[&>tr:nth-child(5)>td]:border-b-0">
          {rows.slice(0, OVERVIEW_ROWS).map((row) => (
            <TableRow key={row.id} className={ROW_HEIGHT.compact}>
              {row.cells.map((cell, i) => (
                <TableCell
                  key={i}
                  className={cn(
                    "whitespace-nowrap",
                    cellClass(columns[i] ?? { header: "" }),
                  )}
                >
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** A section while loading: the same lines and the same frame, so nothing moves when the page arrives. */
export function OverviewSectionSkeleton({
  foot = true,
  leadLinks = 0,
}: {
  foot?: boolean;
  /** The lead is this many text links (the orders' counts) instead of a sentence: they wrap like the links. */
  leadLinks?: number;
}) {
  return (
    <div className={SECTION}>
      <Skeleton className="w-full max-w-56 text-xl">&nbsp;</Skeleton>
      {leadLinks > 0 ? (
        <div className={cn(LEAD, "flex flex-wrap gap-x-6 gap-y-1")}>
          {Array.from({ length: leadLinks }, (_, i) => (
            <Skeleton key={i} className={cn(LINK_LINE, "w-40")} />
          ))}
        </div>
      ) : (
        <Skeleton className={cn(LEAD, "w-full max-w-xl")}>&nbsp;</Skeleton>
      )}
      <div className={cn(FRAME, "mt-4")}>
        <div className="h-10 border-b border-border bg-surface" />
        {Array.from({ length: OVERVIEW_ROWS }, (_, i) => (
          <div
            key={i}
            className={cn(
              "flex items-center px-4",
              i < OVERVIEW_ROWS - 1 && "border-b border-border",
              ROW_HEIGHT.compact,
            )}
          >
            <Skeleton className="h-4 w-full" />
          </div>
        ))}
      </div>
      {/* The link under the table: a text link's line. */}
      {foot ? <Skeleton className={cn(FOOT, LINK_LINE, "w-40")} /> : null}
    </div>
  );
}
