/**
 * Loading state of /kupac/firma/clanovi: the header and a few comfortable table rows in the table's frame, without
 * a footer bar (the list is not paged). The buttons come under the table, so it does not move when the members arrive.
 */
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return (
    <PageSkeleton
      density="comfortable"
      rows={3}
      withFooter={false}
      action="w-36"
    />
  );
}
