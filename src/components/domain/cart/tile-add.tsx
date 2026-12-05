"use client";

/**
 * The catalogue tile's add control (D8-A1; DESIGN.md → Shopping mode → Tile).
 *
 *   not in the cart   "Dodajte" — a SECONDARY button (a grid holds many; the solid green one is reserved). It
 *                     adds the product's minimum order quantity and the cart drawer slides in.
 *   in the cart       the button has turned into the QuantityStepper, showing the line's quantity; − and +
 *                     move by the product's step, and at the minimum − takes the product out again — the
 *                     tile is back to "Dodajte".
 *   out of stock      the button is switched off and described by the tile's stock badge, which says why
 *                     (`aria-disabled`, not `disabled`: it stays reachable by Tab, so the reason is read).
 *                     "Availability unknown" does NOT switch it off: the checkout asks the supplier again.
 *                     A product that is already in the cart keeps its stepper, so it can be taken out.
 *
 * A refused change is explained under the control (`role="alert"`). The stepper announces every quantity.
 */
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { QuantityStepper } from "@/components/domain/product/quantity-stepper";
import { Button } from "@/components/ui/button";
import type { CartErrorKey } from "@/lib/cart/errors";
import type { QuantityRules } from "@/lib/products/quantity";
import { cn } from "@/lib/utils";
import { useCart } from "./cart-context";
import { ButtonSpinner, CartError } from "./cart-error";
import { useLineQuantity } from "./use-line-quantity";

export function TileAdd({
  productId,
  name,
  rules,
  unitLabel,
  outOfStock,
  stockBadgeId,
}: {
  productId: string;
  name: string;
  rules: QuantityRules;
  /** The short unit ("kom", "kg"). */
  unitLabel: string;
  outOfStock: boolean;
  /** The id of the tile's stock badge — the visible reason for a switched-off button. */
  stockBadgeId: string;
}) {
  const t = useTranslations();
  const { add } = useCart();
  const line = useLineQuantity(productId);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<CartErrorKey | null>(null);
  const inCart = line.quantity > 0;

  // After "Uklonite iz korpe" the stepper is gone: the keyboard focus goes to the button that replaced it.
  const button = useRef<HTMLButtonElement>(null);
  const focusButton = useRef(false);
  useEffect(() => {
    if (!inCart && focusButton.current) {
      focusButton.current = false;
      button.current?.focus();
    }
  }, [inCart]);

  async function addMinimum() {
    if (adding || outOfStock) return;
    setAdding(true);
    setAddError(null);
    setAddError(await add(productId, rules.minOrderQty));
    setAdding(false);
  }

  return (
    // Above the tile's link layer. The drawer returns the focus to this tile's quantity field when it closes.
    <div data-cart-return={productId} className="relative z-10">
      {inCart ? (
        <QuantityStepper
          value={line.quantity}
          onChange={line.change}
          onRemove={() => {
            focusButton.current = true;
            line.remove();
          }}
          rules={rules}
          unitLabel={unitLabel}
          dense
        />
      ) : (
        <Button
          ref={button}
          type="button"
          aria-label={t("catalogue.list.addLabel", { name })}
          aria-disabled={outOfStock || undefined}
          aria-describedby={outOfStock ? stockBadgeId : undefined}
          // The aria-label hides the visible "Dodajemo…": say the pending state another way.
          aria-busy={adding || undefined}
          disabled={adding}
          onClick={() => void addMinimum()}
          className={cn(
            "w-full",
            outOfStock && "cursor-not-allowed opacity-50 hover:bg-background",
          )}
        >
          {adding ? (
            <>
              <ButtonSpinner />
              {t("cart.add.adding")}
            </>
          ) : (
            t("catalogue.list.add")
          )}
        </Button>
      )}
      <CartError
        error={addError ?? line.error}
        rules={rules}
        className="mt-1"
      />
    </div>
  );
}
