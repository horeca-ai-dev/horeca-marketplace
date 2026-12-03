/**
 * Loading state of /admin/commission: the header, the four figures and compact table rows at their final sizes, so
 * nothing moves when the page arrives. The figures take PageSkeleton's slot between the header and the table.
 */
import { LedgerKpisSkeleton } from "@/components/domain/ledger/ledger-kpis";
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return <PageSkeleton density="compact" toolbar={<LedgerKpisSkeleton />} />;
}
