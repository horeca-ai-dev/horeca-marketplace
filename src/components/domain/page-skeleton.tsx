/**
 * PageSkeleton (DESIGN.md → States, "Loading"): the page header plus table rows at their final
 * heights, so nothing shifts when the data arrives. For a route's loading.tsx:
 *
 *   export default function Loading() { return <PageSkeleton density="compact" />; }
 *
 * A page with filters above its table passes their skeleton as `toolbar` (FilterBarSkeleton), built
 * from the same layout classes as the real filter bar (FILTER_BAR, FILTER_FIELD). A page with a button in
 * its header passes the button's width as `action`: on a narrow screen the real button wraps under the
 * title, and without its skeleton everything below would drop by its height when the page arrives.
 *
 * No spinner (spinners are only for pending buttons) and no pulse. The region is `aria-busy` with a
 * screen-reader-only "Učitavamo…", since the grey blocks themselves are hidden from assistive tech.
 */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type Density = "comfortable" | "compact";

/**
 * The frame around every table (DataTable, its empty state, this skeleton): 1 px border, 6 px radius,
 * no shadow (DESIGN.md → Spacing, shape). `overflow-hidden` clips the header's tint to the corners.
 */
export const TABLE_FRAME =
  "overflow-hidden rounded-md border border-border bg-background";

/** The footer bar inside the frame: "1–25 od 61" and the page buttons. */
export const TABLE_FOOTER =
  "flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border bg-surface px-4 py-2 text-sm";

/** A filter bar above a table: fields bottom-aligned, wrapping on narrow screens, 16 px above the table. */
export const FILTER_BAR = "mb-4 flex flex-wrap items-end gap-4";

/** One filter: its label (14 px / 20 px line) 4 px above the control. */
export const FILTER_FIELD = "flex flex-col gap-1";

/**
 * The skeleton of a filter bar. `fields` are the controls' width classes, left to right; `label: false`
 * for a control without its own label — the search button, which sits on the controls' line 8 px after
 * its input (the search form's own gap), not 16 px. `className` is for a field that is not as wide as its
 * control at every width (the admin's order filters grow below `md`): the same class as the real field.
 */
export function FilterBarSkeleton({
  fields,
}: {
  fields: readonly { width: string; label?: boolean; className?: string }[];
}) {
  return (
    <div className={FILTER_BAR}>
      {fields.map(({ width, label = true, className }, i) => (
        <div key={i} className={cn(FILTER_FIELD, !label && "-ml-2", className)}>
          {label ? <Skeleton className="h-5 w-20" /> : null}
          <Skeleton className={cn("h-(--control-h)", width)} />
        </div>
      ))}
    </div>
  );
}

/**
 * The height of a line that holds a text link (text-link.ts): the link is 24 px high, 44 px on touch — not the
 * 20 px of the small text around it. For the skeleton of a back link or a link under a table.
 */
export const LINK_LINE = "h-6 pointer-coarse:h-11";

/** A section heading (h2, `text-xl`): its line is 30 px. */
export const SECTION_HEADING = "h-7.5";

/**
 * One form field as Field / TextField draw it: the label (20 px line), the optional help line, the control —
 * each 4 px apart — and the always-present (empty) error region, which takes one more 4 px gap.
 */
export function FieldSkeleton({
  help = false,
  control = "h-(--control-h)",
}: {
  help?: boolean;
  /** The control's height class (a textarea: `h-24`). */
  control?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Skeleton className="h-5 w-32" />
      {help ? <Skeleton className="h-5 w-full max-w-64" /> : null}
      <Skeleton className={cn(control, "w-full")} />
      <div />
    </div>
  );
}

/** Row heights from globals.css: 56 px (buyer) / 40 px (supplier, admin). */
export const ROW_HEIGHT: Record<Density, string> = {
  comfortable: "h-(--row-h-comfortable)",
  compact: "h-(--row-h-compact)",
};

/**
 * PageHeader's layout (page-header.tsx), for skeletons: the title block and, when the page has a header
 * button, a block of its size (`action` = its width class) that wraps under the title like the button does.
 */
export function PageHeaderSkeleton({
  withDescription = true,
  action,
}: {
  withDescription?: boolean;
  action?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 pt-8 pb-8">
      {/* H1 (36 px line) and the optional sentence under it (14 px, 20 px line). */}
      <div className="w-full max-w-96">
        <Skeleton className="h-9 w-full max-w-64" />
        {withDescription ? <Skeleton className="mt-1 h-5 w-full" /> : null}
      </div>
      {action ? <Skeleton className={cn("h-(--control-h)", action)} /> : null}
    </div>
  );
}

export function PageSkeleton({
  density = "comfortable",
  rows = 8,
  withDescription = true,
  withFooter = true,
  toolbar,
  action,
}: {
  density?: Density;
  rows?: number;
  withDescription?: boolean;
  /** The table's footer bar (row count + page buttons) — on for paged tables. */
  withFooter?: boolean;
  /** The filter bar between the header and the table (a FilterBarSkeleton). */
  toolbar?: ReactNode;
  /** The width class of the header's button (`w-32`), for a page that has one. */
  action?: string;
}) {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="page-skeleton">
      <span className="sr-only">{t("loading")}</span>
      <PageHeaderSkeleton withDescription={withDescription} action={action} />
      {toolbar}
      {/* The framed table: header (40 px), rows, footer. */}
      <div className={TABLE_FRAME}>
        <div className="h-10 border-b border-border bg-surface" />
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className={cn(
              "flex items-center px-4",
              // A line between rows only; the footer (or the frame) closes the last one.
              i < rows - 1 && "border-b border-border",
              ROW_HEIGHT[density],
            )}
          >
            <Skeleton className="h-4 w-full" />
          </div>
        ))}
        {withFooter ? (
          <div className={TABLE_FOOTER}>
            <Skeleton className="h-4 w-24" />
          </div>
        ) : null}
      </div>
    </div>
  );
}
