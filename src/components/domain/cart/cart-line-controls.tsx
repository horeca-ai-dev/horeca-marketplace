"use client";

/**
 * What the buyer can do with one line on the cart page (D8-A1): change the quantity (QuantityStepper, by the
 * product's minimum and step) or take the line out.
 *
 * A change is shown at once and sent shortly after the last tap (useLineQuantity); the page's amounts follow
 * when the server has answered (CartPageSync). A refused change is explained under the control
 * (`role="alert"`) and the stepper goes back to the stored quantity. While a removed line is still on the
 * page, it says so (`role="status"`) instead of offering the controls again.
 *
 * Removing takes the controls away, so the keyboard focus is moved first (cart-focus.ts): to the next line's
 * remove button, else the previous line's, else the next group, else the empty cart's "Otvorite katalog".
 */
import { useTranslations } from "next-intl";
import { QuantityStepper } from "@/components/domain/product/quantity-stepper";
import { Button } from "@/components/ui/button";
import type { QuantityRules } from "@/lib/products/quantity";
import { CartError } from "./cart-error";
import { moveFocusAfterRemove } from "./cart-focus";
import { useLineQuantity } from "./use-line-quantity";

export function CartLineControls({
  productId,
  name,
  rules,
  unitLabel,
}: {
  productId: string;
  name: string;
  rules: QuantityRules;
  unitLabel: string;
}) {
  const t = useTranslations("cart.line");
  const line = useLineQuantity(productId);

  if (line.quantity === 0) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("removing")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-start gap-2">
        <QuantityStepper
          value={line.quantity}
          onChange={line.change}
          rules={rules}
          unitLabel={unitLabel}
          // 208 px: with two 44 px buttons (touch) and the unit, a narrower one cut a two-digit quantity.
          className="w-52"
        />
        <Button
          type="button"
          variant="ghost"
          data-cart-remove=""
          aria-label={t("removeLabel", { name })}
          onClick={(event) => {
            moveFocusAfterRemove(event.currentTarget);
            line.remove();
          }}
        >
          {t("remove")}
        </Button>
      </div>
      <CartError error={line.error} rules={rules} />
    </div>
  );
}

/** A line whose product is no longer on offer: it can only be taken out. */
export function RemoveGoneLine({
  productId,
  quantity,
}: {
  productId: string;
  quantity: number;
}) {
  const t = useTranslations("cart");
  const line = useLineQuantity(productId);
  const removing = line.quantity === 0;
  return (
    <div className="flex flex-col items-end gap-1">
      {removing ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("line.removing")}
        </p>
      ) : (
        <Button
          type="button"
          variant="ghost"
          data-cart-remove=""
          aria-label={t("gone.removeLabel", { qty: quantity })}
          onClick={(event) => {
            moveFocusAfterRemove(event.currentTarget);
            line.remove();
          }}
        >
          {t("line.remove")}
        </Button>
      )}
      <CartError error={line.error} rules={{ minOrderQty: 1, orderStep: 1 }} />
    </div>
  );
}
