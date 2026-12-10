/**
 * Loading state of /kupac/poredjenje (stretch S2, S2-A1): the page header and the compare table's frame — the
 * header row with the photos' squares, then rows. How many attribute rows will come is not known before the
 * products are read, so the frame's height can still change when they arrive; its position and width do not.
 */
import { useTranslations } from "next-intl";
import {
  COMPARE_LABEL_COLUMN,
  COMPARE_PRODUCT_COLUMN,
} from "@/components/domain/compare/compare-table";
import { TABLE_FRAME } from "@/components/domain/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const COLUMNS = [0, 1];
const ROWS = 8;

export default function Loading() {
  const t = useTranslations("common");
  return (
    <div aria-busy="true" data-slot="compare-skeleton">
      <span className="sr-only">{t("loading")}</span>
      {/* PageHeader without a description: 32 px above and below the H1's 36 px line. */}
      <div className="pt-8 pb-8">
        <Skeleton className="h-9 w-full max-w-64" />
      </div>
      <div className={TABLE_FRAME}>
        <div className="flex bg-surface">
          <div className={cn(COMPARE_LABEL_COLUMN, "shrink-0")} />
          {COLUMNS.map((column) => (
            <div
              key={column}
              className={cn(COMPARE_PRODUCT_COLUMN, "flex-1 px-3 py-3")}
            >
              <Skeleton className="mb-2 aspect-square w-24" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="mt-3 h-(--control-h) w-32" />
            </div>
          ))}
        </div>
        {Array.from({ length: ROWS }, (_, row) => (
          <div key={row} className="flex border-t border-border">
            <div className={cn(COMPARE_LABEL_COLUMN, "shrink-0 px-3 py-3")}>
              <Skeleton className="h-5 w-16" />
            </div>
            {COLUMNS.map((column) => (
              <div
                key={column}
                className={cn(COMPARE_PRODUCT_COLUMN, "flex-1 px-3 py-3")}
              >
                <Skeleton className="h-5 w-2/3" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
