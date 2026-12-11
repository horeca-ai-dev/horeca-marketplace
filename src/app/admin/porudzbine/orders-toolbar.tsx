"use client";

/**
 * Filters above the admin's order table (D12-A2): the order's status and its payment status — the two filters
 * `listOrders` has. All state lives in the URL (admin-order-list-query.ts); the page reads it and re-queries. A change
 * applies at once, goes back to page 1, closes the panel and REPLACES the history entry (table-url.ts), so Back leaves
 * the page. Same pattern as the supplier's sub-order toolbar.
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
import { ADMIN_ORDER_FILTER_PARAMS } from "@/lib/orders/admin-order-list-query";
import { ORDER_PAYMENT_STATUSES, ORDER_STATUSES } from "@/lib/schemas/order";
import { cn } from "@/lib/utils";
import { TOOLBAR_FIELD, TOOLBAR_WIDTH } from "./toolbar-layout";

/** Radix Select has no empty value: this one means "no filter". */
const ALL = "all";

type FilterName = keyof typeof ADMIN_ORDER_FILTER_PARAMS;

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
          ADMIN_ORDER_FILTER_PARAMS[name as FilterName],
          value ?? "",
        ]),
      ),
    );
}

/** The list without any filter. */
export function useResetFiltersHref() {
  return useFilterHref()({ status: "", paymentStatus: "" });
}

export function OrdersToolbar({ filtered }: { filtered: boolean }) {
  const t = useTranslations("adminOrders.filters");
  const tStatus = useTranslations("status");
  const router = useRouter();
  const params = useSearchParams();
  const hrefWith = useFilterHref();
  const resetHref = useResetFiltersHref();
  const ids = { status: useId(), paymentStatus: useId() };

  // A value the page ignored (typo, old link) shows as "all" — what the list really is.
  const status = params.get(ADMIN_ORDER_FILTER_PARAMS.status);
  const paymentStatus = params.get(ADMIN_ORDER_FILTER_PARAMS.paymentStatus);
  const current = {
    status: ORDER_STATUSES.find((s) => s === status) ?? ALL,
    paymentStatus:
      ORDER_PAYMENT_STATUSES.find((s) => s === paymentStatus) ?? ALL,
  };

  const go = (changes: Partial<Record<FilterName, string>>) =>
    navigateTable(router, hrefWith(changes));

  return (
    <div className={FILTER_BAR}>
      <div className={cn(FILTER_FIELD, TOOLBAR_FIELD)}>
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
            {ORDER_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {tStatus(`order.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className={cn(FILTER_FIELD, TOOLBAR_FIELD)}>
        <Label htmlFor={ids.paymentStatus}>{t("paymentStatus")}</Label>
        <Select
          value={current.paymentStatus}
          onValueChange={(v) => go({ paymentStatus: v === ALL ? "" : v })}
        >
          <SelectTrigger
            id={ids.paymentStatus}
            className={TOOLBAR_WIDTH.paymentStatus}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allPaymentStatuses")}</SelectItem>
            {ORDER_PAYMENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {/* The badge hides `not_applicable`; the filter names it in words (D12-A2). */}
                {s === "not_applicable"
                  ? t("notApplicable")
                  : tStatus(`orderPayment.${s}`)}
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
