/**
 * Loading state of the price editor (DESIGN.md → States, "Loading"): the header, the two intro lines, one tier
 * row and the buyer-price table's frame at their final sizes. Without this file the parent's loading.tsx (the
 * products TABLE skeleton) would show.
 */
import { useTranslations } from "next-intl";
import { ROW_HEIGHT, TABLE_FRAME } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-64" />
        <Skeleton className="mt-1 h-5 w-full max-w-96" />
      </div>
      <div className="flex max-w-3xl flex-col gap-8">
        <Skeleton className="h-5 w-48" />
        <div className="flex flex-col gap-1">
          <Skeleton className="h-6 w-full max-w-md" />
          <Skeleton className="h-5 w-full max-w-xl" />
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-7 w-48" />
          <div className="grid gap-4 md:grid-cols-[10rem_12rem]">
            {[0, 1].map((field) => (
              <div key={field} className="flex flex-col gap-1">
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-(--control-h) w-full" />
              </div>
            ))}
          </div>
          <Skeleton className="h-(--control-h) w-56" />
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-7 w-48" />
          <div className={TABLE_FRAME}>
            <div className="h-10 border-b border-border bg-surface" />
            {[0, 1].map((row) => (
              <div
                key={row}
                className={`flex items-center border-b border-border px-4 last:border-b-0 ${ROW_HEIGHT.compact}`}
              >
                <Skeleton className="h-4 w-full" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
