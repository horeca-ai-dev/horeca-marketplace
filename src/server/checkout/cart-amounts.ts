/**
 * The cart page's amounts WITH VAT (D8-A1).
 *
 * `CartView` (D8-B1) carries net amounts only — VAT is the checkout's. The cart page shows net / VAT / gross
 * anyway (DESIGN.md: "net / VAT / total is explicit"; the card option says how much will be charged), and no
 * money arithmetic may happen outside money.ts (rule 7). So the amounts come from the checkout's own pure
 * `buildCheckoutView`, which computes VAT per line with money.ts and sums the rounded lines — exactly what
 * the checkout will show and `placeOrder` will store for the same cart.
 *
 * It is called with NO stock answers (an empty map: the cart page never asks the suppliers' stock APIs —
 * that is the checkout's fresh check). With no answers the checkout view marks every line's stock and every
 * group's availability "unknown"; those fields mean nothing here and are DROPPED: this function returns
 * amounts only. The cart page's stock badges come from `CartView` (the 5-minute cache).
 */
import type { Amounts, CartAmounts } from "@/lib/cart/amounts";
import type { CartView } from "@/lib/schemas/cart";
import { buildCheckoutView } from "./checkout";

const amountsOf = ({ netCents, vatCents, grossCents }: Amounts): Amounts => ({
  netCents,
  vatCents,
  grossCents,
});

export function cartAmounts(cart: CartView): CartAmounts {
  const checkout = buildCheckoutView(cart, new Map());
  return {
    lines: Object.fromEntries(
      checkout.groups.flatMap((group) =>
        group.lines.map((line) => [line.productId, amountsOf(line)]),
      ),
    ),
    groups: Object.fromEntries(
      checkout.groups.map((group) => [group.supplierOrgId, amountsOf(group)]),
    ),
    total: amountsOf(checkout),
  };
}
