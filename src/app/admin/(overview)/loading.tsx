/**
 * Loading state of /admin: the header and the three sections at their final sizes (overview-parts.tsx: the same
 * lines and the same fixed frame as the page), so nothing moves when the page arrives. The orders' lead is three
 * links, which wrap on a phone; a link's line is 24 px (44 px on touch). The third section has no link under its
 * table.
 *
 * In the `(overview)` route group, so it is the loading state of /admin only: a loading.tsx directly in admin/ would
 * also show this skeleton for every admin route without its own.
 */
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { OverviewSectionSkeleton } from "./overview-parts";

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      {/* PageHeader: 32 px above and below; H1 (36 px line) and the sentence under it (20 px line). */}
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-64" />
        <Skeleton className="mt-1 h-5 w-full max-w-96" />
      </div>
      <OverviewSectionSkeleton />
      {/* Orders: three count links instead of a sentence. */}
      <OverviewSectionSkeleton leadLinks={3} />
      <OverviewSectionSkeleton foot={false} />
    </div>
  );
}
