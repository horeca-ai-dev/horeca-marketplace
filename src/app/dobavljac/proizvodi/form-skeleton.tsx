/**
 * Loading state of the product form pages (DESIGN.md → States, "Loading"): the page header and the
 * first fields at their final sizes — label (20 px line) 4 px above a control, fields 16 px apart, two
 * columns from `md` like the form. No spinner; the region is `aria-busy` with a screen-reader text.
 *
 * `status`: the edit page's line between the header and the form (the status badge and its hint, 32 px above
 * the form); the "new product" page has none.
 */
import { useTranslations } from "next-intl";
import {
  FieldSkeleton,
  SECTION_HEADING,
} from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function ProductFormSkeleton({ status = false }: { status?: boolean }) {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-64" />
        <Skeleton className="mt-1 h-5 w-full max-w-96" />
      </div>
      {status ? (
        <div className="mb-8 flex flex-wrap items-center gap-2">
          {/* The badge (24 px) and the hint (14 px text, 20 px line). */}
          <Skeleton className="h-6 w-20" />
          <Skeleton className="h-5 w-full max-w-64" />
        </div>
      ) : null}
      <div className="flex max-w-3xl flex-col gap-4">
        <Skeleton className={cn(SECTION_HEADING, "w-48")} />
        <div className="grid gap-4 md:grid-cols-2">
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
        <FieldSkeleton control="h-36" />
        <div className="grid gap-4 md:grid-cols-2">
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
      </div>
    </div>
  );
}
