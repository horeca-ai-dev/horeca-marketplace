/**
 * Loading state of /kupac/zahtjevi: the header, the status filter and comfortable (56 px) table rows at their
 * final sizes (toolbar-layout.ts), so the table does not move when the page arrives.
 *
 * Known difference: the header's „Novi zahtjev" button is not drawn (PageSkeleton has no action slot). From `md`
 * it sits beside the title and changes no height; on a phone it wraps under the description, so the table moves
 * down by one control there when the page arrives.
 */
import {
  FilterBarSkeleton,
  PageSkeleton,
} from "@/components/domain/page-skeleton";
import { TOOLBAR_WIDTH } from "@/components/domain/rfq/toolbar-layout";

export default function Loading() {
  return (
    <PageSkeleton
      density="comfortable"
      action="w-32"
      toolbar={<FilterBarSkeleton fields={[{ width: TOOLBAR_WIDTH.status }]} />}
    />
  );
}
