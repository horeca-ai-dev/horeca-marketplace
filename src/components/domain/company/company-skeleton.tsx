/**
 * Loading state of /kupac/firma and /dobavljac/firma (DESIGN.md → States, "Loading"): the page header with its
 * "Članovi firme" button and the profile section at their final sizes; the page's second section (locations, bank
 * details) is the caller's `children`.
 *
 * Drawn as the OWNER sees the page — the role is not known before the page is read. A member who is not the owner
 * gets one sentence more under the profile heading and no "Uredite podatke" button.
 *
 * No spinner; the region is `aria-busy` with a screen-reader text (the grey blocks are hidden from assistive tech).
 */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { DETAIL_LIST, DETAIL_ROW, SECTION_HEADING_ROW } from "./layout";

/** Legal name, tax ID, VAT number, address, e-mail, phone. */
const PROFILE_ROWS = 6;

/** A section's H2 (text-xl: 28 px line) and one button on the right. */
export function SectionHeadingSkeleton({ children }: { children?: ReactNode }) {
  return (
    <div className={SECTION_HEADING_ROW}>
      <Skeleton className="h-7 w-48 max-w-full" />
      {children ?? <Skeleton className="h-(--control-h) w-36" />}
    </div>
  );
}

/** Rows of a detail list: label (14 px, 20 px line) and value (16 px, 24 px line). */
export function DetailRowsSkeleton({ rows }: { rows: number }) {
  return (
    <div className={DETAIL_LIST}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={DETAIL_ROW}>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-6 w-56 max-w-full" />
        </div>
      ))}
    </div>
  );
}

export function CompanyPageSkeleton({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="company-skeleton">
      <span className="sr-only">{t("loading")}</span>
      {/* PageHeader: H1 (36 px line), the sentence under it (20 px line) and the secondary button, wrapping alike. */}
      <div className="flex flex-wrap items-start justify-between gap-4 pt-8 pb-8">
        <div className="min-w-0">
          <Skeleton className="h-9 w-64 max-w-full" />
          <Skeleton className="mt-1 h-5 w-96 max-w-full" />
        </div>
        <Skeleton className="h-(--control-h) w-32" />
      </div>
      <div className="flex flex-col gap-4">
        <SectionHeadingSkeleton />
        <DetailRowsSkeleton rows={PROFILE_ROWS} />
      </div>
      {children}
    </div>
  );
}
