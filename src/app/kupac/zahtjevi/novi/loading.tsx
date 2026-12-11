/**
 * Loading state of the RFQ form (DESIGN.md → States, "Loading"): the header and the form's fields at their sizes.
 * Without this file the parent's loading.tsx (the list's TABLE skeleton) would show.
 */
import { useTranslations } from "next-intl";
import { PageHeaderSkeleton } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

function FieldSkeleton({ tall = false }: { tall?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <Skeleton className="h-5 w-32" />
      <Skeleton className={tall ? "h-24 w-full" : "h-(--control-h) w-full"} />
    </div>
  );
}

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <PageHeaderSkeleton action="w-40" />
      <div className="flex max-w-xl flex-col gap-4">
        <FieldSkeleton />
        <FieldSkeleton tall />
        {/* Quantity and unit: a pair from `md`; the date and the location have the full width (rfq-form.tsx). */}
        <div className="grid gap-4 md:grid-cols-2">
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
        <FieldSkeleton />
        <FieldSkeleton />
        <Skeleton className="h-5 w-32" />
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="h-(--control-h) w-full max-w-md" />
        ))}
        <Skeleton className="h-(--control-h) w-full" />
      </div>
    </div>
  );
}
