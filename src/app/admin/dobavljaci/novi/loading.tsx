/**
 * Loading state of /admin/dobavljaci/novi — without it the parent's loading.tsx (the supplier TABLE skeleton) would
 * show while the form loads. The header and the first fields at their final sizes: a legend (28 px line) 16 px above
 * its fields, a label (20 px line) 4 px above a control, fields 16 px apart.
 */
import { useTranslations } from "next-intl";
import { PageHeaderSkeleton } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <PageHeaderSkeleton action="w-44" />
      <div className="flex max-w-xl flex-col gap-4">
        <Skeleton className="h-7 w-32" />
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-(--control-h) w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
