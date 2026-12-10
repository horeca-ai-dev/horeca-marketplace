/**
 * Loading state of the order confirmation (D9-A2; DESIGN.md → States, "Loading"): the page header with its
 * sentence, the intro, one sub-order card with two lines and the summary — in the page's own layout and sizes
 * (OrderConfirmationView), so nothing moves when the order arrives. No spinner, no pulse; `aria-busy` with a
 * screen-reader-only "Učitavamo…".
 */
import { useTranslations } from "next-intl";
import {
  CART_CARD,
  CART_LAYOUT,
  CART_SUMMARY,
} from "@/components/domain/cart/cart-page-view";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="confirmation-skeleton">
      <span className="sr-only">{t("loading")}</span>
      {/* PageHeader with a description: 32 px above and below the H1 (36 px) and its sentence (4 + 20 px). */}
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-72" />
        <Skeleton className="mt-1 h-5 w-full max-w-80" />
      </div>
      <div className={CART_LAYOUT}>
        <div className="flex min-w-0 flex-col gap-6">
          <Skeleton className="h-5 w-full max-w-2xl" />
          <div className={CART_CARD}>
            <Skeleton className="h-[26px] w-48" />
            {/* Number, mode, status: three rows of a 24 px badge. */}
            <div className="mt-2 flex flex-col gap-1">
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-6 w-56" />
            </div>
            <div className="mt-3 divide-y divide-border border-y border-border">
              {[0, 1].map((i) => (
                <div key={i} className="flex justify-between gap-4 py-3">
                  <div className="flex flex-1 flex-col gap-1">
                    <Skeleton className="h-6 w-2/3" />
                    <Skeleton className="h-5 w-1/2" />
                  </div>
                  <Skeleton className="h-6 w-20" />
                </div>
              ))}
            </div>
            <div className="mt-3 ml-auto flex max-w-xs flex-col gap-1">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-6 w-full" />
            </div>
            <div className="mt-4 border-t border-border pt-3">
              <Skeleton className="h-5 w-full" />
            </div>
          </div>
        </div>
        <div className={CART_SUMMARY}>
          <Skeleton className="h-[26px] w-40" />
          <div className="mt-3 flex flex-col gap-1">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
          <div className="mt-4 flex flex-col gap-1 border-t border-border pt-4">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="my-2 h-[62px] w-full" />
            <Skeleton className="h-6 w-full" />
          </div>
          {/* „Nastavite kupovinu" and „Pogledajte porudžbine". */}
          <Skeleton className="mt-4 h-(--control-h) w-full" />
          <Skeleton className="mt-2 h-(--control-h) w-full" />
        </div>
      </div>
    </div>
  );
}
