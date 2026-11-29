/**
 * Loading state of /buyer (the catalogue, D7-A1): the page header, the toolbar and a grid of square tiles
 * at their final sizes (components/domain/catalogue/layout.ts), so nothing moves when the page arrives.
 *
 * In the route group `(catalogue)` on purpose: a loading.tsx directly in /buyer would also be the loading
 * state of every other buyer page (company, product page), and they are not a grid.
 */
import { CatalogueSkeleton } from "@/components/domain/catalogue/product-grid";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <>
      {/* PageHeader without a description: 32 px above and below the H1's 36 px line. */}
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-40" />
      </div>
      <CatalogueSkeleton />
    </>
  );
}
