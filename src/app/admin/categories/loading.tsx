/**
 * Loading state of /admin/categories: the header and compact table rows at their final sizes, so nothing moves when
 * the tree arrives. The tree is not paged, so there is no footer bar.
 */
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return <PageSkeleton density="compact" withFooter={false} />;
}
