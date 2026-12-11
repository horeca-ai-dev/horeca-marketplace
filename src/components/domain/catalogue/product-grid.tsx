/**
 * The catalogue's grid of tiles and its skeletons (D7-A1; DESIGN.md → States, "Loading": a grid loads as
 * square tiles of the final size, no spinner, no pulse).
 *
 * The skeleton tile is built from the same classes as ProductTile (layout.ts), block for block: the
 * square, two name lines, the supplier line, the badge line, the price with its note, the button, the
 * compare checkbox.
 */
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProductCard } from "@/lib/schemas/search";
import { cn } from "@/lib/utils";
import {
  COMPARE_TOGGLE_ROW,
  GRID,
  RAIL,
  SKELETON_TILES,
  SUMMARY,
  TILE,
  TILE_BADGE,
  TILE_BODY,
  TILE_NAME,
  TILE_PRICE,
  TOOLBAR,
  TOOLBAR_SORT,
  WITH_RAIL,
} from "./layout";
import { ProductTile } from "./product-tile";

export function ProductGrid({ items }: { items: ProductCard[] }) {
  return (
    <ul className={GRID}>
      {items.map((product) => (
        <li key={product.id} className="min-w-0">
          <ProductTile product={product} />
        </li>
      ))}
    </ul>
  );
}

function TileSkeleton() {
  return (
    <div className={TILE}>
      <Skeleton className="aspect-square w-full rounded-b-none" />
      <div className={TILE_BODY}>
        <div className={cn(TILE_NAME, "flex flex-col justify-center gap-2")}>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
        <div className="flex h-5 items-center">
          <Skeleton className="h-3.5 w-1/2" />
        </div>
        <div className={TILE_BADGE}>
          <Skeleton className="h-6 w-24" />
        </div>
        <div className={TILE_PRICE}>
          {/* The price line (26 px) and the note under it (16 px). */}
          <div className="flex h-[26px] items-center">
            <Skeleton className="h-5 w-24" />
          </div>
          <div className="flex h-4 items-center">
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
        <Skeleton className="h-(--control-h) w-full" />
        {/* The „Uporedite“ checkbox (20 px) and its label. */}
        <div className={COMPARE_TOGGLE_ROW}>
          <Skeleton className="size-5" />
          <Skeleton className="h-3.5 w-20" />
        </div>
      </div>
    </div>
  );
}

/** As many grey tiles as there were (or will probably be) real ones. */
export function ProductGridSkeleton({
  count = SKELETON_TILES,
}: {
  count?: number;
}) {
  return (
    <div className={GRID} data-slot="product-grid-skeleton">
      {Array.from({ length: Math.max(1, count) }, (_, i) => (
        <TileSkeleton key={i} />
      ))}
    </div>
  );
}

/** The search box and the sort select: a label line (20 px) 4 px above a control. */
function ToolbarSkeleton() {
  // The sort field (label + control); the "Filteri" button is not drawn — the skeleton only has to keep
  // the toolbar's height.
  return (
    <div className={TOOLBAR}>
      <div className={cn("flex flex-col gap-1", TOOLBAR_SORT)}>
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-(--control-h) w-full" />
      </div>
    </div>
  );
}

/** The whole catalogue while its first page loads (the route's loading.tsx), under the page header. */
export function CatalogueSkeleton() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="catalogue-skeleton">
      <span className="sr-only">{t("loading")}</span>
      <div className={WITH_RAIL}>
        {/* The rail: a group title (20 px) and a few rows, twice. */}
        <div className={cn(RAIL, "space-y-6")}>
          {[5, 3].map((rows) => (
            <div key={rows} className="space-y-3">
              <Skeleton className="h-5 w-24" />
              {Array.from({ length: rows }, (_, i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          ))}
        </div>
        <div className="min-w-0">
          <ToolbarSkeleton />
          {/* The compare line (CompareStatus): one control high, 16 px above the summary. */}
          <div className="mb-4 flex h-(--control-h) items-center max-md:h-[calc(var(--control-h)*2+0.25rem)] max-md:items-start">
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <div className={SUMMARY}>
            <Skeleton className="h-5 w-28" />
          </div>
          <ProductGridSkeleton />
        </div>
      </div>
    </div>
  );
}
