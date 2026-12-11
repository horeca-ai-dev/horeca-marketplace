/**
 * Loading state of /admin/provizija/{supplierId}: the header, the balance block and compact table rows at their
 * final sizes, so nothing moves when the page arrives. The balance block takes PageSkeleton's slot between the
 * header and the table.
 */
import { LedgerBalanceSkeleton } from "@/components/domain/ledger/ledger-balance";
import { PageSkeleton } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      action="w-36"
      toolbar={
        // The page's row: the balance and, to its right (under it when narrow), the record buttons.
        <div className="flex flex-wrap items-end justify-between gap-x-4">
          <LedgerBalanceSkeleton />
          <Skeleton className="mb-8 h-(--control-h) w-48" />
        </div>
      }
    />
  );
}
