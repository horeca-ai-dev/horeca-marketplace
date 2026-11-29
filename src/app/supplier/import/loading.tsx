/**
 * Loading state of /supplier/import: the header, the "Novi uvoz" block at its final size (heading, the sentence, the
 * category row, the dropzone) and compact table rows, so the page does not jump when it arrives. The latest import's
 * report sits between them only when there is one, and grows with its content anyway.
 */
import { PageSkeleton } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton
      density="compact"
      rows={5}
      toolbar={
        <div className="mb-8 flex max-w-3xl flex-col gap-4">
          {/* h2 (text-xl), the steps sentence (two lines of 14 px text). */}
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-10 w-full" />
          {/* Label, help, the select (40 px) and the template button beside it. */}
          <div className="flex items-end gap-4">
            <div className="flex flex-1 flex-col gap-1">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-5 w-64" />
              <Skeleton className="h-10 w-full" />
            </div>
            <Skeleton className="h-10 w-40" />
          </div>
          {/* FileDropzone: icon, prompt, button, hint inside 24 px padding. */}
          <Skeleton className="h-48 w-full" />
        </div>
      }
    />
  );
}
