"use client";

/**
 * The filter above a contract table (D12-A3; /buyer/contracts and /supplier/contracts): the contract's status — the
 * one filter `listAgreements` has. All state lives in the URL (contract-list-query.ts); the page reads it and
 * re-queries. A change applies at once, goes back to page 1, closes the panel and REPLACES the history entry
 * (table-url.ts), so Back leaves the page. A copy of the buyer's order toolbar, shared by both sides.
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
import { CONTRACT_FILTER_PARAMS } from "@/lib/agreements/contract-list-query";
import { AGREEMENT_STATUSES } from "@/lib/schemas/agreement";
import { TOOLBAR_WIDTH } from "./toolbar-layout";

/** Radix Select has no empty value: this one means "no filter". */
const ALL = "all";

/** The current URL with the status changed (empty = removed), back on page 1. */
function useStatusHref() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return (status: string) =>
    filterHref(pathname, query, { [CONTRACT_FILTER_PARAMS.status]: status });
}

/** The list without the filter. */
export function useResetFilterHref() {
  return useStatusHref()("");
}

export function ContractsToolbar({ filtered }: { filtered: boolean }) {
  const t = useTranslations("agreements.list.filters");
  const tStatus = useTranslations("status");
  const router = useRouter();
  const params = useSearchParams();
  const hrefWith = useStatusHref();
  const resetHref = useResetFilterHref();
  const id = useId();

  // A value the page ignored (typo, old link) shows as "all" — what the list really is.
  const status = params.get(CONTRACT_FILTER_PARAMS.status);
  const current = AGREEMENT_STATUSES.find((s) => s === status) ?? ALL;

  return (
    <div className={FILTER_BAR}>
      <div className={FILTER_FIELD}>
        <Label htmlFor={id}>{t("status")}</Label>
        <Select
          value={current}
          onValueChange={(v) =>
            navigateTable(router, hrefWith(v === ALL ? "" : v))
          }
        >
          <SelectTrigger id={id} className={TOOLBAR_WIDTH.status}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("allStatuses")}</SelectItem>
            {AGREEMENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {tStatus(`contract.${s}`)}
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
