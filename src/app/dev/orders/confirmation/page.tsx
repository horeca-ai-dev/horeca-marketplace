/**
 * /dev/orders/confirmation — the buyer's order confirmation (D9-A2) drawn from a sample order, without a session or
 * a database: `getOrder` is a stub until D10-B1b, so this is how the page can be looked at now. Local and staging
 * only: the /dev layout answers 404 in production.
 *
 * The same `OrderConfirmationView` the real route draws, inside a plain frame (no buyer shell). Two samples:
 *   ?sample=mixed   (default) direct + platform + a cancelled platform sub-order
 *   ?sample=direct  one direct sub-order — the only kind of order the checkout can place while card payment is off
 *
 * The real route never imports the sample (src/lib/orders/testing/), only this page and the unit tests do.
 */
import { OrderConfirmationView } from "@/components/domain/orders/order-confirmation-view";
import {
  SAMPLE_ORDER,
  SAMPLE_SUB_ORDERS,
} from "@/lib/orders/testing/order-detail-fixture";
import type { OrderDetail } from "@/lib/schemas/order";

/** The sample's direct sub-order on its own: the order's figures are that sub-order's (copied, not computed). */
function directOnly(): OrderDetail {
  const { DIRECT } = SAMPLE_SUB_ORDERS;
  return {
    ...SAMPLE_ORDER,
    paymentStatus: "not_applicable",
    netCents: DIRECT.netCents,
    vatCents: DIRECT.vatCents,
    grossCents: DIRECT.grossCents,
    platformGrossCents: 0,
    directGrossCents: DIRECT.grossCents,
    subOrders: [DIRECT],
  };
}

export default async function OrderConfirmationPreview({
  searchParams,
}: PageProps<"/dev/orders/confirmation">) {
  const { sample } = await searchParams;
  const order = sample === "direct" ? directOnly() : SAMPLE_ORDER;
  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 pb-16 font-sans md:px-8">
      <OrderConfirmationView order={order} />
    </main>
  );
}
