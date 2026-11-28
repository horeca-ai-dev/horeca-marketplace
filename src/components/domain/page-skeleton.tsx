/**
 * PageSkeleton (DESIGN.md → States, "Loading"): the page header plus table rows at their final
 * heights, so nothing shifts when the data arrives. For a route's loading.tsx:
 *
 *   export default function Loading() { return <PageSkeleton density="compact" />; }
 *
 * No spinner (spinners are only for pending buttons) and no pulse. The region is `aria-busy` with a
 * screen-reader-only "Učitavamo…", since the grey blocks themselves are hidden from assistive tech.
 */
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

/** Row heights from globals.css: 56 px (buyer) / 40 px (supplier, admin). */
export const ROW_HEIGHT: Record<Density, string> = {
  comfortable: "h-(--row-h-comfortable)",
  compact: "h-(--row-h-compact)",
};

export function PageSkeleton({
  density = "comfortable",
  rows = 8,
  withDescription = true,
  withFooter = true,
}: {
  density?: Density;
  rows?: number;
  withDescription?: boolean;
  /** The table's footer bar (row count + page buttons) — on for paged tables. */
  withFooter?: boolean;
}) {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="page-skeleton">
      <span className="sr-only">{t("loading")}</span>
      {/* PageHeader: H1 (36 px line) and the optional sentence under it (24 px line). */}
      <Skeleton className="h-9 w-full max-w-64" />
      {withDescription ? (
        <Skeleton className="mt-1 h-6 w-full max-w-96" />
      ) : null}
      {/* The first section starts 32 px below the header; then the framed table: header (40 px), rows, footer. */}
      <div className={cn("mt-8", TABLE_FRAME)}>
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
