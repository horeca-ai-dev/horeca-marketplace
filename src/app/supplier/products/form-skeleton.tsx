/**
 * Loading state of the product form pages (DESIGN.md → States, "Loading"): the page header and the
 * first fields at their final sizes — label (20 px line) 4 px above a control, fields 16 px apart, two
 * columns from `sm` like the form. No spinner; the region is `aria-busy` with a screen-reader text.
 */
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

function FieldSkeleton({ control = "h-(--control-h)" }: { control?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Skeleton className="h-5 w-32" />
      <Skeleton className={`${control} w-full`} />
    </div>
  );
}

export function ProductFormSkeleton() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-64" />
        <Skeleton className="mt-1 h-5 w-full max-w-96" />
      </div>
      <div className="flex max-w-3xl flex-col gap-4">
        <Skeleton className="h-7 w-48" />
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
        <FieldSkeleton control="h-36" />
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
      </div>
    </div>
  );
}
