/** Loading state of /supplier/products: the header and compact table rows at their final heights. */
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return <PageSkeleton density="compact" />;
}
