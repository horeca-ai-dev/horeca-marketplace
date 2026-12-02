/**
 * /buyer/orders/{orderId}/payment (D10-A3; matrix: order.view) — where the card gateway sends the buyer back
 * (`returnUrl`, with `?payment=<gateway id>&status=<succeeded|declined>` appended by the gateway).
 *
 * Reads the order through `getOrder` only, as the actor, inside `withTx` — exactly like the confirmation page:
 * another buyer's order, an unknown id and an id that is not a UUID are NotFound → 404; a supplier or the platform
 * never gets past `requireArea`.
 *
 * This page CONFIRMS NOTHING. The query string is the gateway's unsigned hint and only chooses a text
 * (`paymentReturnOf`); an order is paid when the worker has processed the signed callback (D11-B2), and then
 * `order.paymentStatus` says so and the buyer goes on to the order confirmation. `?payment=` is not used.
 */
import { redirect } from "next/navigation";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PaymentReturnView } from "@/components/domain/orders/payment-return-view";
import { paymentReturnOf } from "@/lib/orders/payment-return";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrder } from "@/server/domain/orders";
import { loadPage } from "@/server/http/load-page";

export default async function PaymentReturnPage({
  params,
  searchParams,
}: PageProps<"/buyer/orders/[orderId]/payment">) {
  const { actor } = await requireArea("/buyer");
  const { orderId } = await params;
  const { status } = await searchParams;
  const result = await loadPage(() =>
    withTx(actor, (tx) => getOrder(tx, actor, { orderId })),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const order = result.data;
  const kind = paymentReturnOf(order, status);
  // `order.id` is the database's own id, not the URL's text.
  if (kind === "paid") redirect(`/buyer/orders/${order.id}/confirmation`);
  return <PaymentReturnView order={order} kind={kind} />;
}
