/**
 * /buyer/checkout (D9-A1; matrix: cart.view for the view, buyerLocation.list, checkout.placeOrder for the
 * order) — the buyer organization's cart, about to become one order.
 *
 * Two reads, at the same time: `getCheckout` (the cart's supplier groups with VAT, contract state and a FRESH
 * stock answer per supplier — it asks the suppliers' stock APIs outside any transaction and opens its own, so
 * no `withTx` here) and the buyer's active delivery locations (the default first). `loadPage` turns a domain
 * error into the buyer area's status page.
 *
 * Nothing to order (an empty cart, or only lines that are no longer on offer) → back to the cart, which has
 * the empty state and the "remove" buttons.
 *
 * The purchase mode per supplier group arrives from the cart in `?direct=` and is read in the browser
 * (ModeOptions, CheckoutScreen), so this page does not read its search parameters.
 */
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CheckoutScreen } from "@/components/domain/checkout/checkout-screen";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { CART_HREF } from "@/lib/cart/href";
import { CARD_CHECKOUT_ENABLED } from "@/lib/checkout/selection";
import { requireArea } from "@/server/auth/guard";
import { getCheckout } from "@/server/checkout/checkout";
import { withTx } from "@/server/db/tx";
import { listLocations } from "@/server/domain/buyer-locations";
import { loadPage } from "@/server/http/load-page";

export default async function CheckoutPage() {
  const { actor } = await requireArea("/buyer");
  const result = await loadPage(async () => {
    const [view, locations] = await Promise.all([
      getCheckout(actor),
      withTx(actor, (tx) => listLocations(tx, actor)),
    ]);
    return { view, locations };
  });
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const { view, locations } = result.data;
  if (view.groups.length === 0) redirect(CART_HREF);
  const t = await getTranslations("checkout");

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      {/* CheckoutScreen reads the URL's search parameters in the browser. */}
      <Suspense>
        <CheckoutScreen
          view={view}
          // Only what the screen shows — no organization id, no timestamps.
          locations={locations.map((l) => ({
            id: l.id,
            label: l.label,
            addressLine: l.addressLine,
            city: l.city,
            postalCode: l.postalCode,
            isDefault: l.isDefault,
          }))}
          cardEnabled={CARD_CHECKOUT_ENABLED}
        />
      </Suspense>
    </>
  );
}
