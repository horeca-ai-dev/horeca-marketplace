/**
 * /buyer/orders/{orderId}/confirmation (D9-A2; matrix: order.view) — where the checkout sends the buyer after an
 * order was placed.
 *
 * Reads the order through `getOrder` (D10-B1) and its card payment attempts through `getOrderPayments` (D16-A1: why
 * the last payment failed, next to „Platite ponovo"), as the actor, in one `withTx` — this page has no query of its
 * own. Who may see it is decided there and by RLS: the buying organization's members only. Another buyer's order,
 * an unknown id and an id that is not a UUID are all NotFound from `getOrder` → `loadPage` → the buyer area's 404
 * (never 403, rule 6); a supplier or the platform never gets past `requireArea`.
 *
 * The drawing is `OrderConfirmationView`; the /dev preview draws the same component with a sample order.
 */
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { OrderConfirmationView } from "@/components/domain/orders/order-confirmation-view";
import { failedPaymentReasonOf } from "@/lib/orders/payment-return";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrder } from "@/server/domain/orders";
import { getOrderPayments } from "@/server/domain/payments";
import { loadPage } from "@/server/http/load-page";

export default async function OrderConfirmationPage({
  params,
}: PageProps<"/buyer/orders/[orderId]/confirmation">) {
  const { actor } = await requireArea("/buyer");
  const { orderId } = await params;
  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      order: await getOrder(tx, actor, { orderId }),
      payments: await getOrderPayments(tx, actor, { orderId }),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const { order, payments } = result.data;
  return (
    <OrderConfirmationView
      order={order}
      failedReason={failedPaymentReasonOf(order, payments.attempts)}
    />
  );
}
