"use client";

/**
 * Above the grid (D7-A1): the search box and the sort select. Both write the URL and nothing else — the
 * page reads it and searches again; typo tolerance is the server's job.
 *
 * The search box submits like a form (Enter or the button); an empty box removes the query. The sort
 * applies on change. Either one goes back to page 1 and replaces the history entry.
 *
 * The search box lives here for now; DESIGN.md puts it in the header (a follow-up task).
 */
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  changeFilters,
  changeSort,
  sortOptionOf,
} from "@/lib/products/catalogue-url";
import { cn } from "@/lib/utils";
import { useCatalogueUrl } from "./catalogue-navigation";
import { TOOLBAR, TOOLBAR_SEARCH, TOOLBAR_SORT } from "./layout";

const FIELD = "flex flex-col gap-1";

export function CatalogueToolbar({
  children,
}: {
  /** After the sort: the button that opens the filter sheet (below `lg`). */
  children?: ReactNode;
}) {
  const t = useTranslations("catalogue.list");
  const { filters, go } = useCatalogueUrl();
  const ids = { q: useId(), sort: useId() };

  // Re-keyed by the URL value, so Back and "Poništite…" also reset the text in the box.
  const urlQ = filters.q ?? "";
  const [q, setQ] = useState(urlQ);
  const [qFromUrl, setQFromUrl] = useState(urlQ);
  if (qFromUrl !== urlQ) {
    setQFromUrl(urlQ);
    setQ(urlQ);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    go(changeFilters(filters, { q: q.trim() || undefined }));
  }

  return (
    <div className={TOOLBAR}>
      <form role="search" onSubmit={search} className={TOOLBAR_SEARCH}>
        <div className={cn(FIELD, "min-w-0 flex-1")}>
          <Label htmlFor={ids.q}>{t("search.label")}</Label>
          <Input
            id={ids.q}
            type="search"
            name="q"
            value={q}
            maxLength={100}
            autoComplete="off"
            enterKeyHint="search"
            onChange={(event) => setQ(event.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary">
          {t("search.submit")}
        </Button>
      </form>

      <div className={cn(FIELD, TOOLBAR_SORT)}>
        <Label htmlFor={ids.sort}>{t("sort.label")}</Label>
        <Select
          value={sortOptionOf(filters)}
          onValueChange={(id) => go(changeSort(filters, id))}
        >
          <SelectTrigger id={ids.sort} className="w-full">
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
