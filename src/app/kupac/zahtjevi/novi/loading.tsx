/**
 * Loading state of the RFQ form (DESIGN.md → States, "Loading"): the header and the form's fields at their sizes.
 * Without this file the parent's loading.tsx (the list's TABLE skeleton) would show.
 */
import { useTranslations } from "next-intl";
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
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-80" />
        <Skeleton className="mt-1 h-5 w-full max-w-xl" />
      </div>
      <div className="flex max-w-xl flex-col gap-4">
        <FieldSkeleton />
        <FieldSkeleton tall />
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
        <Skeleton className="h-5 w-32" />
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} className="h-(--control-h) w-full max-w-md" />
        ))}
        <Skeleton className="h-(--control-h) w-full" />
      </div>
    </div>
  );
}
