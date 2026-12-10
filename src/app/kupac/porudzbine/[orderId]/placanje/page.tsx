/**
 * /kupac/porudzbine/{orderId}/placanje (D10-A3, D16-A1; matrix: order.view, payment.view) — where the card gateway sends
 * the buyer back (`returnUrl`, with `?payment=<gateway id>&status=<succeeded|declined|processing>` and, for some
 * failures, `&reason=<code>` appended by the gateway; README → "Mock card gateway: test cards and outcomes").
 *
 * Reads the order through `getOrder` and its card payment attempts through `getOrderPayments` (D16-B1), as the
 * actor, in one `withTx`: another buyer's order, an unknown id and an id that is not a UUID are NotFound → 404; a
 * supplier or the platform never gets past `requireArea`.
 *
 * This page CONFIRMS NOTHING. The query string is the gateway's unsigned hint: it only chooses a text while the
 * newest attempt is still open (`paymentReturnOf`). What the worker wrote from the signed event wins — a paid order
 * goes on to the order confirmation, a failed attempt shows its stored reason. `?payment=` is not used.
 */
import { redirect } from "next/navigation";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PaymentReturnView } from "@/components/domain/orders/payment-return-view";
import { paymentReturnOf } from "@/lib/orders/payment-return";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrder } from "@/server/domain/orders";
import { getOrderPayments } from "@/server/domain/payments";
import { loadPage } from "@/server/http/load-page";

export default async function PaymentReturnPage({
  params,
  searchParams,
}: PageProps<"/kupac/porudzbine/[orderId]/placanje">) {
  const { actor } = await requireArea("/kupac");
  const { orderId } = await params;
  const { status, reason } = await searchParams;
  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      order: await getOrder(tx, actor, { orderId }),
      payments: await getOrderPayments(tx, actor, { orderId }),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const { order, payments } = result.data;
  const shown = paymentReturnOf(order, payments.attempts, { status, reason });
  // `order.id` is the database's own id, not the URL's text.
  if (shown.kind === "paid") redirect(`/kupac/porudzbine/${order.id}/potvrda`);
  return <PaymentReturnView order={order} shown={shown} />;
}
