"use client";

/**
 * The product page's add area (D7-A2): quantity stepper + "Dodajte u korpu".
 *
 * UNTIL THE CART EXISTS (D8-A1) the button is switched off and says why, in visible text. It does nothing —
 * no toast, no pretend cart. D8-A1 replaces the reason with the real action (and with the stock reasons:
 * out of stock / availability unknown).
 *
 * - `aria-disabled`, not `disabled`: the button stays reachable by Tab and a screen reader reads the reason
 *   (`aria-describedby`), which a natively disabled button would hide from keyboard users.
 * - Rendered ONCE. Below `lg` the same element is a bar fixed to the bottom of the screen (padded by the
 *   safe-area inset); from `lg` it sits in the pinned right column. The page leaves room for the bar.
 * - Not the solid green button: in shopping mode that one belongs to the cart drawer (DESIGN.md).
 */
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "./quantity-stepper";

export function AddToCart({
  minOrderQty,
  orderStep,
  unitLabel,
}: {
  minOrderQty: number;
  orderStep: number;
  unitLabel: string;
}) {
  const t = useTranslations("catalogue.product");
  const reasonId = useId();
  const [quantity, setQuantity] = useState(minOrderQty);

  return (
    <div
      data-slot="add-to-cart"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:static lg:z-auto lg:border-0 lg:p-0"
    >
      <div className="flex items-start gap-2 lg:flex-col lg:items-stretch lg:gap-3">
        <QuantityStepper
          value={quantity}
          onChange={setQuantity}
          rules={{ minOrderQty, orderStep }}
          unitLabel={unitLabel}
          className="w-44 shrink-0 lg:w-full"
        />
        <Button
          type="button"
          aria-disabled="true"
          aria-describedby={reasonId}
          className="min-w-0 flex-1 cursor-not-allowed opacity-50 hover:bg-background lg:flex-none"
        >
          {t("add")}
        </Button>
      </div>
      <p id={reasonId} className="mt-2 text-xs text-muted-foreground">
        {t("addUnavailable")}
      </p>
    </div>
  );
}
