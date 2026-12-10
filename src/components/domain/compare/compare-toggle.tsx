"use client";

/**
 * „Uporedite“ — the checkbox that puts one product into the compare selection (stretch S2, S2-A1), on a
 * catalogue tile and in the product page's buy block.
 *
 * - The visible label is one word; the accessible name adds the product („Uporedite: Radni sto …“), so a list
 *   of tiles does not read as twenty identical checkboxes.
 * - A fifth product is not selected: the box stays unticked and a toast says why. The boxes are not switched
 *   off at four — a disabled control needs its reason next to it (DESIGN.md → States), on every tile.
 * - Until the browser has read the stored selection the box is unticked (the server does not know it).
 */
import { useId } from "react";
import { useTranslations } from "next-intl";
import { COMPARE_TOGGLE_ROW } from "@/components/domain/catalogue/layout";
import { notify } from "@/components/domain/toaster";
import { Checkbox } from "@/components/ui/checkbox";
import { COMPARE_MAX } from "@/lib/products/compare";
import { cn } from "@/lib/utils";
import { toggleCompareSelection, useCompareSelection } from "./compare-store";

export function CompareToggle({
  productId,
  name,
  className,
}: {
  productId: string;
  name: string;
  className?: string;
}) {
  const t = useTranslations("catalogue.compare");
  const id = useId();
  const checked = useCompareSelection().includes(productId);

  function toggle() {
    if (toggleCompareSelection(productId).change === "full") {
      notify.info(t("limit", { max: COMPARE_MAX }));
    }
  }

  return (
    <div
      data-slot="compare-toggle"
      className={cn(COMPARE_TOGGLE_ROW, "text-sm", className)}
    >
      <Checkbox
        id={id}
        checked={checked}
        aria-label={t("toggleNamed", { name })}
        onCheckedChange={toggle}
      />
      <label htmlFor={id} className="flex items-center self-stretch">
        {t("toggle")}
      </label>
    </div>
  );
}
