/**
 * Loading state of the price editor (DESIGN.md → States, "Loading"): the header, the back link, the two intro
 * lines, then both sections with what they always have — heading and description; for the tiers the "no tiers"
 * line (most products have none; each saved tier adds a row when the page arrives), "Dodajte nivo" and the save
 * button; for the buyer prices the table's frame (the table, or stacked rows in a narrow frame) and the add button. Without this file the parent's loading.tsx
 * (the products TABLE skeleton) would show.
 */
import { useTranslations } from "next-intl";
import {
  LINK_LINE,
  ROW_HEIGHT,
  SECTION_HEADING,
  TABLE_FRAME,
} from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const ROWS = [0, 1];

/** A section's heading and the sentence under it (14 px text, 4 px below). */
function SectionIntro() {
  return (
    <div>
      <Skeleton className={cn(SECTION_HEADING, "w-48")} />
      <Skeleton className="mt-1 h-5 w-full max-w-xl" />
    </div>
  );
}

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-64" />
        <Skeleton className="mt-1 h-5 w-full max-w-96" />
      </div>
      <div className="flex max-w-3xl flex-col gap-8">
        {/* The back link: a text link's line. */}
        <Skeleton className={cn(LINK_LINE, "w-48")} />
        <div className="flex flex-col gap-1">
          <Skeleton className="h-6 w-full max-w-md" />
          <Skeleton className="h-5 w-full max-w-xl" />
        </div>
        <div className="flex flex-col gap-4">
          <SectionIntro />
          {/* The form: the "no tiers" line, the add button, the (empty) error region, the save button. */}
          <div className="flex flex-col gap-4">
            <Skeleton className="h-5 w-full max-w-72" />
            <Skeleton className="h-(--control-h) w-36" />
            <div />
            <Skeleton className="h-(--control-h) w-full sm:w-44" />
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <SectionIntro />
          {/* The DataTable's two shapes, by the frame's own width like the table (768 px): the table's header
              and rows, or stacked rows — the buyer, the line of price, dates and state, „Obrišite". */}
          <div className={cn(TABLE_FRAME, "@container")}>
            <div className="hidden @min-[48rem]:block">
              <div className="h-10 border-b border-border bg-surface" />
              {ROWS.map((row) => (
                <div
                  key={row}
                  className={cn(
                    "flex items-center border-b border-border px-4 last:border-b-0",
                    ROW_HEIGHT.compact,
                  )}
                >
                  <Skeleton className="h-4 w-full" />
                </div>
              ))}
            </div>
            <div className="@min-[48rem]:hidden">
              {ROWS.map((row) => (
                <div
                  key={row}
                  className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0"
                >
                  <div className="flex h-8 items-end">
                    <Skeleton className="h-6 w-1/2" />
                  </div>
                  <Skeleton className="h-6 w-full" />
                  <Skeleton className="h-(--control-h) w-24" />
                </div>
              ))}
            </div>
          </div>
          <Skeleton className="h-(--control-h) w-48" />
        </div>
      </div>
    </div>
  );
}
