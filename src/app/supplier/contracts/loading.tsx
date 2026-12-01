/**
 * Loading state of /supplier/contracts: the header with its one sentence and compact table rows in the
 * table's frame, so nothing moves when the requests arrive.
 */
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return <PageSkeleton density="compact" rows={5} />;
}
