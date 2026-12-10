/**
 * Loading state of /kupac/porudzbine: the header, the status filter and comfortable (56 px) table rows at their final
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
      density="comfortable"
      toolbar={<FilterBarSkeleton fields={[{ width: TOOLBAR_WIDTH.status }]} />}
    />
  );
}
