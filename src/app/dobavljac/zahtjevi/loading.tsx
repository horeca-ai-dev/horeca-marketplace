/**
 * Loading state of /dobavljac/zahtjevi: the header, the status filter and compact table rows at their final sizes
 * (toolbar-layout.ts), so the table does not move when the requests arrive.
 */
import {
  FilterBarSkeleton,
  PageSkeleton,
} from "@/components/domain/page-skeleton";
import { TOOLBAR_WIDTH } from "@/components/domain/rfq/toolbar-layout";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      toolbar={<FilterBarSkeleton fields={[{ width: TOOLBAR_WIDTH.status }]} />}
    />
  );
}
