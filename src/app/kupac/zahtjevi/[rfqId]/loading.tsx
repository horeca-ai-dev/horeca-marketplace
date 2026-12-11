/**
 * Loading state of one RFQ's page in the buyer area (DESIGN.md → States, "Loading"): the header, the back link,
 * the facts, the description and the comparison table's frame with comfortable (56 px) rows. Without this file the
 * parent's loading.tsx (the list's TABLE skeleton, with its filter bar) would show.
 */
import { ROW_HEIGHT, TABLE_FRAME } from "@/components/domain/page-skeleton";
import { RfqDetailSkeleton } from "@/components/domain/rfq/rfq-detail-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <RfqDetailSkeleton facts={5} wide action="w-40">
      <div className="flex flex-col gap-4">
        <div>
          <Skeleton className="h-7 w-64" />
          <Skeleton className="mt-1 h-5 w-full max-w-xl" />
        </div>
        <div className={TABLE_FRAME}>
          <div className="h-10 border-b border-border bg-surface" />
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className={`flex items-center border-b border-border px-4 last:border-b-0 ${ROW_HEIGHT.comfortable}`}
            >
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      </div>
    </RfqDetailSkeleton>
  );
}
