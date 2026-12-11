"use client";

/**
 * The product page's add area (D7-A2, made real by D8-A1): quantity stepper + "Dodajte u korpu".
 *
 * - The stepper chooses how much to ADD (it starts at the product's minimum). The button adds that to the
 *   product's cart line and the cart drawer slides in; "U korpi: 12 kom" under it says what the line holds.
 * - Out of stock: the button is switched off and the sentence under it says why. `aria-disabled`, not
 *   `disabled`: it stays reachable by Tab and a screen reader reads the reason (`aria-describedby`).
 *   "Availability unknown" does NOT switch it off — the checkout asks the supplier again.
 * - A refused add (the quantity rule with what is already in the cart, a product that is gone) is explained
 *   under the button (`role="alert"`), never in a toast.
 * - Rendered ONCE. Below `lg` the same element is a bar fixed to the bottom of the screen (padded by the
 *   safe-area inset); from `lg` it sits in the pinned right column. The page leaves room for the bar.
 * - Not the solid green button: in shopping mode that one belongs to the cart drawer (DESIGN.md).
 */
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { useCart } from "@/components/domain/cart/cart-context";
import { ButtonSpinner, CartError } from "@/components/domain/cart/cart-error";
import { Button } from "@/components/ui/button";
import type { CartErrorKey } from "@/lib/cart/errors";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { QuantityStepper } from "./quantity-stepper";

export function AddToCart({
  productId,
  minOrderQty,
  orderStep,
  unitLabel,
  outOfStock,
}: {
  productId: string;
  minOrderQty: number;
  orderStep: number;
  unitLabel: string;
  outOfStock: boolean;
}) {
  const t = useTranslations();
  const { add, quantityOf } = useCart();
  const noteId = useId();
  const rules = { minOrderQty, orderStep };
  const [quantity, setQuantity] = useState(minOrderQty);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<CartErrorKey | null>(null);
  const inCart = quantityOf(productId);

  async function addChosen() {
    if (adding || outOfStock) return;
    setAdding(true);
    setError(null);
    setError(await add(productId, quantity));
    setAdding(false);
  }

  return (
    <div
      data-slot="add-to-cart"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:static lg:z-auto lg:border-0 lg:p-0"
    >
      <div className="flex items-start gap-2 lg:flex-col lg:items-stretch lg:gap-3">
        <QuantityStepper
          value={quantity}
          onChange={setQuantity}
          rules={rules}
          unitLabel={unitLabel}
          // Dense below `lg` only (no unit inside the box): in the 176 px of the phone's bottom bar the unit left
          // the number about 15 px. The unit is in the limit line under the stepper and in the field's accessible
          // name. From `lg` the stepper has the column's width and shows the unit as before.
          dense="below-lg"
          className="w-44 shrink-0 lg:w-full"
        />
        <Button
          type="button"
          aria-disabled={outOfStock || undefined}
          aria-describedby={noteId}
          disabled={adding}
          onClick={() => void addChosen()}
          className={cn(
            "min-w-0 flex-1 lg:flex-none",
            outOfStock && "cursor-not-allowed opacity-50 hover:bg-background",
          )}
        >
          {adding ? (
            <>
              <ButtonSpinner />
              {t("cart.add.adding")}
            </>
          ) : (
            t("catalogue.product.add")
          )}
        </Button>
      </div>
      <div id={noteId} className="mt-2 text-xs text-muted-foreground">
        {outOfStock ? <p>{t("cart.add.outOfStock")}</p> : null}
        {inCart > 0 ? (
          <p role="status">
            {t("cart.add.inCart", {
              qty: formatNumber(inCart),
              unit: unitLabel,
            })}
          </p>
        ) : null}
      </div>
      <CartError error={error} rules={rules} className="mt-1" />
    </div>
  );
}
