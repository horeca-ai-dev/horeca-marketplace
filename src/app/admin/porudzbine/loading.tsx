/**
 * Loading state of /admin/porudzbine: the header, the two filters and compact table rows at their final sizes
 * (toolbar-layout.ts), so the table does not move when the page arrives.
 */
import {
  FilterBarSkeleton,
  PageSkeleton,
} from "@/components/domain/page-skeleton";
import { TOOLBAR_FIELD, TOOLBAR_WIDTH } from "./toolbar-layout";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      toolbar={
        <FilterBarSkeleton
          fields={[
            { width: TOOLBAR_WIDTH.status, className: TOOLBAR_FIELD },
            { width: TOOLBAR_WIDTH.paymentStatus, className: TOOLBAR_FIELD },
          ]}
        />
      }
    />
  );
}
