/**
 * Loading state of /kupac/korpa (D8-A1; DESIGN.md → States, "Loading"): the page header, two supplier cards
 * and the summary in the page's own layout (cart-page-view.tsx), so nothing jumps when the cart arrives.
 * No spinner, no pulse; `aria-busy` with a screen-reader-only "Učitavamo…".
 */
import { useTranslations } from "next-intl";
import {
  CART_CARD,
  CART_LAYOUT,
  CART_SUMMARY,
} from "@/components/domain/cart/cart-page-view";
import { Skeleton } from "@/components/ui/skeleton";

function GroupSkeleton() {
  return (
    <div className={CART_CARD}>
      <Skeleton className="h-[26px] w-48" />
      <div className="mt-2 divide-y divide-border border-y border-border">
        {[0, 1].map((i) => (
          <div key={i} className="flex gap-3 py-4">
            <Skeleton className="size-16 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {/* The name and the SKU line are one block; then the price, then the controls. */}
              <div>
                <Skeleton className="h-6 w-2/3" />
                <Skeleton className="h-5 w-1/3" />
              </div>
              <Skeleton className="h-6 w-24" />
              {/* The stepper and „Uklonite": on a phone the button wraps under the stepper. */}
              <div className="flex flex-wrap items-start gap-2">
                <Skeleton className="h-(--control-h) w-52" />
                <Skeleton className="h-(--control-h) w-24" />
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 ml-auto flex max-w-xs flex-col gap-1">
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-6 w-full" />
      </div>
      <div className="mt-4 grid gap-3">
        <Skeleton className="h-[82px] w-full" />
        <Skeleton className="h-[82px] w-full" />
      </div>
    </div>
  );
}

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="cart-skeleton">
      <span className="sr-only">{t("loading")}</span>
      {/* PageHeader without a description: 32 px above and below the H1's 36 px line. */}
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-32" />
      </div>
      <div className={CART_LAYOUT}>
        <div className="flex min-w-0 flex-col gap-6">
          <GroupSkeleton />
          <GroupSkeleton />
        </div>
        <div className={CART_SUMMARY}>
          <Skeleton className="h-[26px] w-32" />
          <div className="mt-3 flex flex-col gap-1">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-6 w-full" />
          </div>
          <Skeleton className="mt-4 h-(--control-h) w-full" />
        </div>
      </div>
    </div>
  );
}
