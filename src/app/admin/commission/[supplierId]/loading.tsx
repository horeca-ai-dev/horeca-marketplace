/**
 * Loading state of /admin/commission/{supplierId}: the header, the balance block and compact table rows at their
 * final sizes, so nothing moves when the page arrives. The balance block takes PageSkeleton's slot between the
 * header and the table.
 */
import { LedgerBalanceSkeleton } from "@/components/domain/ledger/ledger-balance";
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return <PageSkeleton density="compact" toolbar={<LedgerBalanceSkeleton />} />;
}
