/**
 * Loading state of one RFQ's page in the supplier area (DESIGN.md → States, "Loading"): the header, the back
 * link, the facts, the description and the quote form at their sizes — the four fields (price, lead time and
 * validity have a help line), the note and the button. Without this file the parent's loading.tsx (the inbox
 * TABLE skeleton) would show.
 */
import {
  FieldSkeleton,
  SECTION_HEADING,
} from "@/components/domain/page-skeleton";
import { RfqDetailSkeleton } from "@/components/domain/rfq/rfq-detail-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export default function Loading() {
  return (
    <RfqDetailSkeleton facts={6}>
      <div className="flex flex-col gap-4">
        <Skeleton className={cn(SECTION_HEADING, "w-40")} />
        <div className="flex max-w-xl flex-col gap-4">
          <Skeleton className="h-5 w-full" />
          <div className="grid items-start gap-4 md:grid-cols-2">
            <FieldSkeleton help />
            <FieldSkeleton />
            <FieldSkeleton help />
            <FieldSkeleton help />
          </div>
          {/* The note: a textarea of 96 px. */}
          <FieldSkeleton control="h-24" />
          <Skeleton className="h-(--control-h) w-full" />
        </div>
      </div>
    </RfqDetailSkeleton>
  );
}
