/**
 * Why a cart change did not happen, next to the control the buyer used (DESIGN.md → States: errors are shown
 * where the user acted; toasts are for background results). `role="alert"`: read out as soon as it appears.
 */
import { useTranslations } from "next-intl";
import type { CartErrorKey } from "@/lib/cart/errors";
import { formatNumber } from "@/lib/format";
import { maxQuantity, type QuantityRules } from "@/lib/products/quantity";
import { cn } from "@/lib/utils";

export function CartError({
  error,
  rules,
  className,
}: {
  error: CartErrorKey | null;
  /** The product's quantity rules — the quantity message names them. */
  rules: QuantityRules;
  className?: string;
}) {
  const t = useTranslations();
  if (!error) return null;
  return (
    <p role="alert" className={cn("text-xs text-negative-text", className)}>
      {error === "cart.errors.quantity"
        ? t(error, {
            min: formatNumber(rules.minOrderQty),
            step: formatNumber(rules.orderStep),
            max: formatNumber(maxQuantity(rules)),
          })
        : t(error)}
    </p>
  );
}

/** The spinner of a pending button (DESIGN.md → States: spinners only inside a pending button). */
export function ButtonSpinner() {
  return (
    <span
      aria-hidden="true"
      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}
