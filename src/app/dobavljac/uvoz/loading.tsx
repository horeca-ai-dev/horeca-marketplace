/**
 * Loading state of /dobavljac/uvoz: the header, the "Novi uvoz" block at its final size (heading, the sentence, the
 * category row with the template button and its reason, the dropzone), the history section's line and heading, and
 * compact table rows, so the page does not jump when it arrives. The latest import's report sits between them only
 * when there is one, and grows with its content anyway.
 */
import {
  FieldSkeleton,
  PageSkeleton,
  SECTION_HEADING,
} from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      rows={5}
      toolbar={
        <>
          <div className="mb-8 flex max-w-3xl flex-col gap-4">
            {/* h2, the steps sentence (two lines of 14 px text). */}
            <Skeleton className={cn(SECTION_HEADING, "w-40")} />
            <Skeleton className="h-10 w-full" />
            {/* The category field and the template button; on a phone the button wraps under the field. Under
                them the button's reason (no category is chosen when the page opens). */}
            <div className="flex flex-wrap items-end gap-4">
              <div className="min-w-0 flex-1 basis-80">
                <FieldSkeleton help />
              </div>
              <Skeleton className="h-(--control-h) w-40" />
              <div className="-mt-2 basis-full">
                <Skeleton className="h-5 w-full max-w-80" />
              </div>
            </div>
            {/* FileDropzone: 24 px padding, icon, prompt, button and hint 12 px apart. */}
            <Skeleton className="h-[calc(9.375rem+var(--control-h))] w-full" />
            {/* The (empty) upload progress region: one more gap. */}
            <div />
          </div>
          {/* „Prethodni uvozi": a line, 32 px, the heading, 16 px to the table. */}
          <div className="mb-4 border-t border-border pt-8">
            <Skeleton className={cn(SECTION_HEADING, "w-48")} />
          </div>
        </>
      }
    />
  );
}
