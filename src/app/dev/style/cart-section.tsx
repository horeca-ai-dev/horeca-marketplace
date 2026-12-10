/**
 * /dev/style → "Cart" (D8-A1): the real cart page (CartPageView) from a sample cart — the three contract
 * states of the purchase-mode options side by side, without a session or a database.
 *
 * The steppers and remove buttons work on a pretend cart (PreviewCart): the quantity changes, the amounts do
 * not (on /kupac/korpa the server computes them again after every change). The mode radios write `?direct=`
 * into THIS page's URL, exactly as on /kupac/korpa.
 */
import { Suspense } from "react";
import { CartPageView } from "@/components/domain/cart/cart-page-view";
import { cartAmounts } from "@/server/checkout/cart-amounts";
import { sampleCart, sampleCartQuantities } from "./cart-fixture";
import { PreviewCart } from "./preview-cart";
import { Section } from "./section";

export function CartSection() {
  const view = sampleCart();
  return (
    <div id="cart">
      <Section
        title="Cart"
        note="The buyer's cart page (D8-A1) from a sample cart: a group with an active contract (direct is the default), one without (direct is off, says why, 'Zatražite ugovor' opens the request dialog — sending fails here, the sample supplier does not exist) and one with a pending request. Also: a changed price, the stock badges, a line that is no longer on offer. Quantities change on a pretend cart; the amounts stay as computed for the sample."
      >
        <PreviewCart quantities={sampleCartQuantities(view)}>
          <Suspense>
            <CartPageView view={view} amounts={cartAmounts(view)} />
          </Suspense>
        </PreviewCart>
      </Section>
    </div>
  );
}
