/**
 * Loading state of /supplier/contracts: the header, the status filter and compact table rows at their final sizes
 * (toolbar-layout.ts), so the table does not move when the contracts arrive.
 */
import { TOOLBAR_WIDTH } from "@/components/domain/agreements/toolbar-layout";
import {
  FilterBarSkeleton,
  PageSkeleton,
} from "@/components/domain/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      toolbar={<FilterBarSkeleton fields={[{ width: TOOLBAR_WIDTH.status }]} />}
    />
  );
}
