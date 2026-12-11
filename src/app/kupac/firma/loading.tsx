/**
 * Loading state of /kupac/firma: the header, the company profile and the delivery locations — their heading row
 * (the archived toggle and "Dodajte lokaciju") and the table's frame with comfortable rows. How many locations
 * there are is not known yet, so the frame's height can still change; its position and width do not.
 *
 * firma/clanovi has its own loading.tsx, which wins there.
 */
import {
  CompanyPageSkeleton,
  SectionHeadingSkeleton,
} from "@/components/domain/company/company-skeleton";
import { ROW_HEIGHT, TABLE_FRAME } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const ROWS = 2;

export default function Loading() {
  return (
    <CompanyPageSkeleton>
      <div className="mt-8 flex flex-col gap-4">
        <SectionHeadingSkeleton>
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-(--control-h) w-44" />
            <Skeleton className="h-(--control-h) w-36" />
          </div>
        </SectionHeadingSkeleton>
        {/* The framed table: header (40 px), then rows; not paged, so no footer bar. */}
        <div className={TABLE_FRAME}>
          <div className="h-10 border-b border-border bg-surface" />
          {Array.from({ length: ROWS }, (_, i) => (
            <div
              key={i}
              className={cn(
                "flex items-center px-4",
                i < ROWS - 1 && "border-b border-border",
                ROW_HEIGHT.comfortable,
              )}
            >
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      </div>
    </CompanyPageSkeleton>
  );
}
