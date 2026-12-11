/**
 * Loading state of /admin/dobavljaci: the header and compact table rows at their final sizes, so nothing moves when
 * the list arrives.
 */
import { PageSkeleton } from "@/components/domain/page-skeleton";

export default function Loading() {
  return <PageSkeleton density="compact" action="w-44" />;
}
