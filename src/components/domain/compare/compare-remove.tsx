"use client";

/**
 * „Uklonite iz poređenja“ under one product of the compare table (stretch S2, S2-A1): takes the product out of
 * the stored selection and replaces the page's URL with the remaining ids (DESIGN.md: a table's URL changes
 * replace the history entry — one Back leaves the page).
 *
 * The button goes with its column. When the new page is there (this component is unmounted by then, so in its
 * cleanup) focus goes to the remove button that took its place — the next product's, or the last one's — and to
 * the page's heading when the table itself is gone (fewer than two products left) (`focusIfLost`, D20-A1).
 */
import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { focusIfLost, pageHeading } from "@/components/domain/focus-targets";
import { Button } from "@/components/ui/button";
import { compareHref } from "@/lib/products/compare";
import { setCompareSelection } from "./compare-store";

export function CompareRemove({
  productId,
  name,
  shown,
}: {
  productId: string;
  name: string;
  /** Every product id the table shows, this one included. */
  shown: readonly string[];
}) {
  const t = useTranslations("catalogue.compare");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  /** Set by a click: this column's place among the products. */
  const removedAt = useRef<number | null>(null);

  useEffect(
    () => () => {
      const index = removedAt.current;
      if (index === null) return;
      focusIfLost(() => {
        const left = document.querySelectorAll<HTMLElement>(
          "[data-compare-remove]",
        );
        return left[Math.min(index, left.length - 1)] ?? pageHeading();
      });
    },
    [],
  );

  function remove() {
    removedAt.current = shown.indexOf(productId);
    const rest = shown.filter((id) => id !== productId);
    setCompareSelection(rest);
    startTransition(() => router.replace(compareHref(rest)));
  }

  return (
    <Button
      type="button"
      variant="ghost"
      data-compare-remove=""
      aria-label={t("removeNamed", { name })}
      disabled={pending}
      onClick={remove}
      // Below `md` the column is 118 px: the text wraps onto two lines and the button grows with it.
      className="-ml-4 max-md:-ml-2 max-md:h-auto max-md:min-h-(--control-h) max-md:w-[calc(100%+0.5rem)] max-md:justify-start max-md:px-2 max-md:py-2 max-md:text-left max-md:whitespace-normal"
    >
      {t("remove")}
    </Button>
  );
}
