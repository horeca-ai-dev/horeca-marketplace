"use client";

/**
 * Above the grid (D7-A1): the sort select (and, from the caller, the "Filteri" button). The sort writes
 * the URL and nothing else — the page reads it and searches again. It applies on change, goes back to
 * page 1 and replaces the history entry.
 *
 * The search box is in the buyer header (HeaderSearch, D7-A4).
 */
import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  SORT_OPTIONS,
  changeSort,
  sortOptionOf,
} from "@/lib/products/catalogue-url";
import { cn } from "@/lib/utils";
import { useCatalogueUrl } from "./catalogue-navigation";
import { TOOLBAR, TOOLBAR_SORT } from "./layout";

const FIELD = "flex flex-col gap-1";

export function CatalogueToolbar({
  children,
}: {
  /** After the sort: the button that opens the filter sheet (below `lg`). */
  children?: ReactNode;
}) {
  const t = useTranslations("catalogue.list");
  const { filters, go } = useCatalogueUrl();
  const sortId = useId();

  return (
    <div className={TOOLBAR}>
      <div className={cn(FIELD, TOOLBAR_SORT)}>
        <Label htmlFor={sortId}>{t("sort.label")}</Label>
        <Select
          value={sortOptionOf(filters)}
          onValueChange={(id) => go(changeSort(filters, id))}
        >
          <SelectTrigger id={sortId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORT_OPTIONS.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {t(`sort.${option.id}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {children}
    </div>
  );
}
