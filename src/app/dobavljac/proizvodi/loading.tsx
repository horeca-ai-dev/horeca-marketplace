/**
 * Loading state of /dobavljac/proizvodi: the header, the filter bar and compact table rows at their final
 * sizes (toolbar-layout.ts), so the table does not move when the page arrives.
 */
import {
  FilterBarSkeleton,
  PageSkeleton,
} from "@/components/domain/page-skeleton";
import { TOOLBAR_WIDTH } from "./toolbar-layout";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      action="w-40"
      toolbar={
        <FilterBarSkeleton
          fields={[
            { width: TOOLBAR_WIDTH.search },
            { width: TOOLBAR_WIDTH.submit, label: false },
            { width: TOOLBAR_WIDTH.status },
            { width: TOOLBAR_WIDTH.category },
          ]}
        />
      }
    />
  );
}
