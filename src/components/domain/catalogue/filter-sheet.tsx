"use client";

/**
 * Below `lg` the filter panel lives in a bottom sheet (D7-A1; DESIGN.md → Shopping mode → Filters,
 * Mobile), opened by the "Filteri" button after the sort. The button says how many filters are active.
 *
 * The sheet stays open while filters change (each change re-searches behind it); its one button at the
 * bottom closes it and says how many products the filters leave. Radix Dialog underneath: focus is
 * trapped inside, Esc closes, focus returns to the button.
 */
import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { activeFilterChips } from "@/lib/products/catalogue-chips";
import type { SearchFacets } from "@/lib/schemas/search";
import { useCatalogueUrl } from "./catalogue-navigation";

export function FilterSheet({
  facets,
  total,
  children,
}: {
  facets: SearchFacets;
  /** Products the current filters leave — the text of the closing button. */
  total: number;
  /** The FilterPanel. */
  children: ReactNode;
}) {
  const t = useTranslations("catalogue.filters");
  const { filters } = useCatalogueUrl();
  const [open, setOpen] = useState(false);
  // The same count as the chips above the grid; the names do not matter here.
  const active = activeFilterChips(filters, facets, null).length;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {/* Its own width: `w-full` on a button that cannot shrink left the sort next to it 0 px wide on a phone. */}
        <Button type="button" className="shrink-0 lg:hidden">
          <Icon icon={SlidersHorizontal} size={16} />
          {active > 0 ? t("openActive", { count: active }) : t("open")}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        closeLabel={t("close")}
        aria-describedby={undefined}
      >
        <SheetHeader className="border-b border-border">
          <SheetTitle>{t("title")}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {children}
        </div>
        <div className="border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <SheetClose asChild>
            <Button type="button" className="w-full">
              {t("show", { count: total })}
            </Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
