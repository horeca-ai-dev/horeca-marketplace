"use client";

/**
 * Filters above the product table (D6-A1): search (name / SKU), status, category. All state lives in
 * the URL (DESIGN.md → How UI talks to the server); the page reads it and re-queries. Changing a filter
 * goes back to page 1 and keeps the sort. Search submits like a form (Enter or the button), the two
 * selects apply on change.
 */
import { useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { TABLE_PARAMS } from "@/components/domain/data-table/table-url";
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
import { FILTER_PARAMS } from "@/lib/products/list-query";
import { PRODUCT_STATUSES } from "@/lib/schemas/product";

/** Radix Select has no empty value: this one means "no filter". */
const ALL = "all";

type FilterName = keyof typeof FILTER_PARAMS;

/** The current URL with some filters changed (empty = removed), back on page 1. */
function useFilterHref() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return (changes: Partial<Record<FilterName, string>>) => {
    const params = new URLSearchParams(query);
    for (const [name, value] of Object.entries(changes)) {
      const key = FILTER_PARAMS[name as FilterName];
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete(TABLE_PARAMS.page);
    const search = params.toString();
    return search ? `${pathname}?${search}` : pathname;
  };
}

/** The list without any filter (the sort stays). */
export function useResetFiltersHref() {
  return useFilterHref()({ q: "", status: "", category: "" });
}

export function ProductsToolbar({
  categories,
  filtered,
}: {
  categories: { id: string; label: string }[];
  filtered: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const params = useSearchParams();
  const filterHref = useFilterHref();
  const resetHref = useResetFiltersHref();
  const ids = { q: useId(), status: useId(), category: useId() };

  // A value the page ignored (typo, old link) shows as "all" — what the list really is.
  const status = params.get(FILTER_PARAMS.status);
  const category = params.get(FILTER_PARAMS.category);
  const current = {
    q: params.get(FILTER_PARAMS.q) ?? "",
    status: PRODUCT_STATUSES.some((s) => s === status) ? status! : ALL,
    category: categories.some((c) => c.id === category) ? category! : ALL,
  };
  // Re-keyed by the URL value, so Back / reset also reset the text in the box.
  const [q, setQ] = useState(current.q);
  const [qFromUrl, setQFromUrl] = useState(current.q);
  if (qFromUrl !== current.q) {
    setQFromUrl(current.q);
    setQ(current.q);
  }

  const go = (changes: Partial<Record<FilterName, string>>) =>
    router.push(filterHref(changes), { scroll: false });

  function search(event: FormEvent) {
    event.preventDefault();
    go({ q: q.trim() });
  }

  return (
    <div className="mb-4 flex flex-wrap items-end gap-4">
      <form
        role="search"
        onSubmit={search}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={ids.q}>{t("products.filters.search")}</Label>
          <Input
            id={ids.q}
            type="search"
            name="q"
            value={q}
            maxLength={100}
            onChange={(e) => setQ(e.target.value)}
            className="w-64"
          />
        </div>
        <Button type="submit" variant="secondary">
          {t("products.filters.submit")}
        </Button>
      </form>

      <div className="flex flex-col gap-1">
        <Label htmlFor={ids.status}>{t("products.filters.status")}</Label>
        <Select
          value={current.status}
          onValueChange={(v) => go({ status: v === ALL ? "" : v })}
        >
          <SelectTrigger id={ids.status} className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>
              {t("products.filters.allStatuses")}
            </SelectItem>
            {PRODUCT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`status.product.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor={ids.category}>{t("products.filters.category")}</Label>
        <Select
          value={current.category}
          onValueChange={(v) => go({ category: v === ALL ? "" : v })}
        >
          <SelectTrigger id={ids.category} className="w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>
              {t("products.filters.allCategories")}
            </SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered ? (
        <Button asChild variant="ghost">
          <Link href={resetHref} scroll={false}>
            {t("products.filters.reset")}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
