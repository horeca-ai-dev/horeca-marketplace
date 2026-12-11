"use client";

/**
 * The compare selection in one line (stretch S2, S2-A1), above the catalogue's grid and in the product page's
 * buy block: how many products are selected, the way to the compare page and „Poništite izbor“.
 *
 * Always rendered, also with nothing selected, and at least one control high — so ticking the first product
 * moves nothing. (At 360 px the two actions wrap under the sentence once they appear.)
 *
 * The link is a text link and the clear button a ghost: a view has at most one green button, and this line
 * sits on pages that have theirs. With one product selected there is no link — the sentence says what is
 * missing.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { TEXT_LINK } from "@/components/domain/text-link";
import { Button } from "@/components/ui/button";
import { COMPARE_MAX, compareHref } from "@/lib/products/compare";
import { cn } from "@/lib/utils";
import { clearCompareSelection, useCompareSelection } from "./compare-store";

export function CompareStatus({ className }: { className?: string }) {
  const t = useTranslations("catalogue.compare");
  const selected = useCompareSelection();
  const count = selected.length;
  return (
    <div
      data-slot="compare-status"
      className={cn(
        "flex min-h-(--control-h) flex-wrap items-center gap-x-4 gap-y-1 text-sm",
        // Below `md` the sentence and „Poništite izbor" take two rows: both are reserved from the start, so the
        // grid under the line does not move when the first product is ticked.
        "max-md:min-h-[calc(var(--control-h)*2+0.25rem)] max-md:content-start",
        className,
      )}
    >
      <p role="status" className="text-muted-foreground">
        {count === 0
          ? t("status.none", { max: COMPARE_MAX })
          : count === 1
            ? t("status.one", { max: COMPARE_MAX })
            : t("status.selected", { count, max: COMPARE_MAX })}
      </p>
      {count >= 2 ? (
        <Link href={compareHref(selected)} className={TEXT_LINK}>
          {t("open")}
        </Link>
      ) : null}
      {count >= 1 ? (
        <Button type="button" variant="ghost" onClick={clearCompareSelection}>
          {t("clear")}
        </Button>
      ) : null}
    </div>
  );
}
