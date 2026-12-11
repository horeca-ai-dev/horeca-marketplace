/**
 * Loading state of one RFQ's page in the supplier area (DESIGN.md → States, "Loading"): the header, the back
 * link, the facts, the description and the quote section at their sizes. Without this file the parent's
 * loading.tsx (the inbox TABLE skeleton) would show.
 */
import { RfqDetailSkeleton } from "@/components/domain/rfq/rfq-detail-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <RfqDetailSkeleton facts={6}>
      <div className="flex max-w-xl flex-col gap-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-5 w-full" />
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((field) => (
            <div key={field} className="flex flex-col gap-1">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-(--control-h) w-full" />
            </div>
          ))}
        </div>
        <Skeleton className="h-(--control-h) w-full" />
      </div>
    </RfqDetailSkeleton>
  );
}
