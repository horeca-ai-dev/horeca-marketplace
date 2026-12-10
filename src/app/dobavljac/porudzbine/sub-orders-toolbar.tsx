"use client";

/**
 * Filters above the supplier's sub-order table (D10-A1): status and purchase mode. All state lives in the URL
 * (sub-order-list-query.ts); the page reads it and re-queries. A change applies at once, goes back to page 1, closes
 * the panel and REPLACES the history entry (table-url.ts), so Back leaves the page.
 */
import { useId } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  TABLE_LINK,
  filterHref,
  navigateTable,
} from "@/components/domain/data-table/table-url";
import { FILTER_BAR, FILTER_FIELD } from "@/components/domain/page-skeleton";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SUB_ORDER_FILTER_PARAMS } from "@/lib/orders/sub-order-list-query";
import { PURCHASE_MODES } from "@/lib/schemas/checkout";
import { SUB_ORDER_STATUSES } from "@/lib/schemas/order";
import { TOOLBAR_WIDTH } from "./toolbar-layout";

/** Radix Select has no empty value: this one means "no filter". */
const ALL = "all";

type FilterName = keyof typeof SUB_ORDER_FILTER_PARAMS;

/** The current URL with some filters changed (empty = removed), back on page 1. */
function useFilterHref() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return (changes: Partial<Record<FilterName, string>>) =>
    filterHref(
      pathname,
      query,
      Object.fromEntries(
        Object.entries(changes).map(([name, value]) => [
          SUB_ORDER_FILTER_PARAMS[name as FilterName],
          value ?? "",
        ]),
      ),
    );
}

/** The list without any filter. */
export function useResetFiltersHref() {
  return useFilterHref()({ status: "", mode: "" });
}

export function SubOrdersToolbar({ filtered }: { filtered: boolean }) {
  const t = useTranslations("supplierOrders.filters");
  const tStatus = useTranslations("status");
  const router = useRouter();
  const params = useSearchParams();
  const hrefWith = useFilterHref();
  const resetHref = useResetFiltersHref();
  const ids = { status: useId(), mode: useId() };

  // A value the page ignored (typo, old link) shows as "all" — what the list really is.
  const status = params.get(SUB_ORDER_FILTER_PARAMS.status);
  const mode = params.get(SUB_ORDER_FILTER_PARAMS.mode);
  const current = {
    status: SUB_ORDER_STATUSES.find((s) => s === status) ?? ALL,
    mode: PURCHASE_MODES.find((m) => m === mode) ?? ALL,
  };

  const go = (changes: Partial<Record<FilterName, string>>) =>
    navigateTable(router, hrefWith(changes));

  return (
    <div className={FILTER_BAR}>
      <div className={FILTER_FIELD}>
        <Label htmlFor={ids.status}>{t("status")}</Label>
        <Select
          value={current.status}
          onValueChange={(v) => go({ status: v === ALL ? "" : v })}
        >
          <SelectTrigger id={ids.status} className={TOOLBAR_WIDTH.status}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
            {SUB_ORDER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {tStatus(`subOrder.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className={FILTER_FIELD}>
        <Label htmlFor={ids.mode}>{t("mode")}</Label>
        <Select
          value={current.mode}
          onValueChange={(v) => go({ mode: v === ALL ? "" : v })}
        >
          <SelectTrigger id={ids.mode} className={TOOLBAR_WIDTH.mode}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allModes")}</SelectItem>
            {PURCHASE_MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {tStatus(`purchaseMode.${m}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered ? (
        <Button asChild variant="ghost">
          <Link href={resetHref} {...TABLE_LINK}>
            {t("reset")}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
