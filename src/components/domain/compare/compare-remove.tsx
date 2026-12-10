"use client";

/**
 * „Uklonite iz poređenja“ under one product of the compare table (stretch S2, S2-A1): takes the product out of
 * the stored selection and replaces the page's URL with the remaining ids (DESIGN.md: a table's URL changes
 * replace the history entry — one Back leaves the page).
 */
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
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

  function remove() {
    const rest = shown.filter((id) => id !== productId);
    setCompareSelection(rest);
    startTransition(() => router.replace(compareHref(rest)));
  }

  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={t("removeNamed", { name })}
      disabled={pending}
      onClick={remove}
      className="-ml-4"
    >
      {t("remove")}
    </Button>
  );
}
