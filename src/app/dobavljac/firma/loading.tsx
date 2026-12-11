/**
 * Loading state of /dobavljac/firma: the header, the company profile and the bank details as the owner sees them
 * (heading with its button, the sentence, the IBAN row). A member who is not the owner gets one sentence there.
 *
 * firma/clanovi has its own loading.tsx, which wins there.
 */
import {
  CompanyPageSkeleton,
  DetailRowsSkeleton,
  SectionHeadingSkeleton,
} from "@/components/domain/company/company-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <CompanyPageSkeleton>
      <div className="mt-8 flex flex-col gap-4">
        <SectionHeadingSkeleton />
        <Skeleton className="h-5 w-full max-w-[70ch]" />
        <DetailRowsSkeleton rows={1} />
      </div>
    </CompanyPageSkeleton>
  );
}
