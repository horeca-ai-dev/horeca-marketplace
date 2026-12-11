/**
 * Loading state of the buyer's product page (DESIGN.md → States, "Loading"), in ProductDetailView's layout: the
 * breadcrumb line, the square photo, the buy block (with the „Uporedite" line and the compare status under
 * the add area) and the start of the specification.
 *
 * Only what every product has is drawn: thumbnails, "Vaša cijena", volume tiers, the contract block and the
 * description exist for some products only, so the page can still grow under the photo and the buy block when it
 * arrives. The photo, the name and the price do not move.
 *
 * Below `lg` the add area is a bar fixed to the bottom (AddToCart), so it is drawn in the flow from `lg` only.
 */
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";

const SPECIFICATION_ROWS = 4;

export function ProductDetailSkeleton() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="product-skeleton" className="max-lg:pb-44">
      <span className="sr-only">{t("loading")}</span>
      {/* Breadcrumb: 14 px text, 20 px line. */}
      <div className="pt-6 pb-4">
        <Skeleton className="h-5 w-64 max-w-full" />
      </div>
      <div className="grid gap-8 lg:grid-cols-2">
        <Skeleton className="aspect-square w-full" />
        <div className="flex flex-col gap-4">
          {/* H1 (36 px line) and the supplier line. */}
          <div>
            <Skeleton className="h-9 w-3/4" />
            <Skeleton className="mt-1 h-5 w-48" />
          </div>
          {/* The price (24 px semibold, 36 px line) and the VAT line. */}
          <div>
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-5 w-32" />
          </div>
          {/* The stock badge. */}
          <Skeleton className="h-6 w-24" />
          {/* Minimum order and order step: two 20 px lines, 4 px apart. */}
          <div className="flex flex-col gap-1">
            <Skeleton className="h-5 w-56" />
            <Skeleton className="h-5 w-48" />
          </div>
          {/* The quantity stepper and "Dodajte u korpu", with the note under them. */}
          <div className="hidden lg:block">
            <div className="flex flex-col gap-3">
              <Skeleton className="h-(--control-h) w-full" />
              <Skeleton className="h-(--control-h) w-full" />
            </div>
            <Skeleton className="mt-2 h-4 w-64" />
          </div>
          {/* „Uporedite" (one control high) and the compare status (one control high; two and 4 px below `md`,
              where the sentence and „Poništite izbor" take two rows — CompareStatus). */}
          <div>
            <div className="flex h-(--control-h) items-center">
              <Skeleton className="h-5 w-28" />
            </div>
            <div className="flex h-(--control-h) items-center max-md:h-[calc(var(--control-h)*2+0.25rem)] max-md:items-start">
              <Skeleton className="h-5 w-full max-w-72" />
            </div>
          </div>
        </div>
      </div>
      <div className="mt-12">
        <Skeleton className="mb-4 h-7.5 w-40" />
        <div className="max-w-3xl border-t border-border">
          {Array.from({ length: SPECIFICATION_ROWS }, (_, i) => (
            <div
              key={i}
              className="grid grid-cols-2 gap-x-4 border-b border-border py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-5 w-32" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
