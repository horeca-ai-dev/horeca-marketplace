/**
 * The skeleton both RFQ detail pages share (DESIGN.md → States, "Loading"): the page header, the back link, the
 * facts (one 20 px line each, 8 px apart — RfqFacts) and the description; `children` is the section under them (the
 * comparison table for the buyer, the quote for the supplier). No spinner, no pulse; the region is `aria-busy`.
 */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  LINK_LINE,
  PageHeaderSkeleton,
} from "@/components/domain/page-skeleton";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

export function RfqDetailSkeleton({
  facts,
  wide = false,
  action,
  children,
}: {
  /** How many fact lines the page shows. */
  facts: number;
  /** The buyer's page is as wide as the container (its table); the supplier's is a column. */
  wide?: boolean;
  /** The width class of the header's button (the buyer's „Zatvorite zahtjev"). */
  action?: string;
  children: ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <div aria-busy="true">
      <span className="sr-only">{t("loading")}</span>
      <PageHeaderSkeleton action={action} />
      <div
        className={
          wide ? "flex flex-col gap-8" : "flex max-w-3xl flex-col gap-8"
        }
      >
        {/* The back link: a text link's line. */}
        <Skeleton className={cn(LINK_LINE, "w-40")} />
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-2">
            {Array.from({ length: facts }, (_, i) => (
              <Skeleton key={i} className="h-5 w-full max-w-72" />
            ))}
          </div>
          <div className="flex flex-col gap-2">
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-6 w-full max-w-xl" />
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
