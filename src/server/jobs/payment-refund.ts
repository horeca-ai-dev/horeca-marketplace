/**
 * The `payment.refund` processor (D12-B1 part 3; decision 012 §6: refunds only by cancelling a paid platform
 * sub-order before shipping). Enqueued when an order became `refund_due`: by the cancellation (`transitionSubOrder`)
 * and by the payment processing (a payment that succeeded after part of the card order was cancelled).
 *
 * The payload is only the order id (rule 11). The amount is never stored: it is worked out NOW, from the order and
 * from the gateway —
 *
 *   refund = what the gateway kept (payment − its refunds so far) − what the order still owes for its card part
 *
 *   1. read (worker login): the order must be `refund_due`; its succeeded card payment; the gross of the NOT
 *      cancelled platform sub-orders (= `app.recompute_order`'s "due");
 *   2. ask the gateway for that payment (outside any transaction) — it must be ours, succeeded, the same amount;
 *   3. nothing left to refund (a refund already made whose event is not recorded yet) → done;
 *   4. otherwise ask the gateway for the refund. The Idempotency-Key is the payment AND the gateway's refunded total:
 *      two jobs that read the same state send the same key — the same amount gives the same refund, another amount is
 *      refused (409) and that job runs again later on the new state. A refund can never be made twice.
 *
 * The refund is RECORDED from the gateway's `refund.succeeded` event (`payment-event.ts`), like a receipt — the
 * gateway's confirmation is the truth. A gateway that does not answer or refuses throws → pg-boss retries
 * (PAYMENT_REFUND_RETRY); after the last try the order stays `refund_due`, which the admin sees.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { orders, payments, subOrders } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import {
  httpPaymentProvider,
  type PaymentProvider,
} from "@/server/payments/gateway-client";
import type { Payload } from "./queues";

const log = getLogger("payment-refund");

/** What the processor did — logged, and asserted by the tests. */
export type PaymentRefundOutcome =
  "unknown_order" | "nothing_due" | "no_payment" | "mismatch" | "requested";

export type PaymentRefundDeps = {
  provider?: Pick<PaymentProvider, "getPayment" | "refundPayment">;
};

export async function processPaymentRefund(
  data: Payload<"payment.refund">,
  { provider = httpPaymentProvider }: PaymentRefundDeps = {},
): Promise<PaymentRefundOutcome> {
  const state = await withSystemTx(async (tx) => {
    const [order] = await tx
      .select({ paymentStatus: orders.paymentStatus })
      .from(orders)
      .where(eq(orders.id, data.orderId));
    if (!order) return null;
    const [payment] = await tx
      .select({
        id: payments.id,
        providerRef: payments.providerRef,
        amountCents: payments.amountCents,
      })
      .from(payments)
      .where(
        and(
          eq(payments.orderId, data.orderId),
          eq(payments.status, "succeeded"),
        ),
      );
    const [due] = await tx
      .select({
        cents: sql<number>`coalesce(sum(${subOrders.grossCents}), 0)::int`,
      })
      .from(subOrders)
      .where(
        and(
          eq(subOrders.orderId, data.orderId),
          eq(subOrders.mode, "platform"),
          ne(subOrders.status, "cancelled"),
        ),
      );
    return {
      paymentStatus: order.paymentStatus,
      payment,
      dueCents: due!.cents,
    };
  });

  if (!state) {
    log.warn(data, "refund job for an order that does not exist");
    return "unknown_order";
  }
  if (state.paymentStatus !== "refund_due") {
    log.info(
      { ...data, paymentStatus: state.paymentStatus },
      "nothing to refund",
    );
    return "nothing_due";
  }
  const { payment } = state;
  if (!payment?.providerRef) {
    log.error(
      data,
      "order is refund_due but has no succeeded card payment — check it",
    );
    return "no_payment";
  }

  // Outside any transaction (rule 11). A GatewayError is thrown on: pg-boss tries again.
  const gateway = await provider.getPayment(payment.providerRef);
  if (
    !gateway ||
    gateway.id !== payment.providerRef ||
    gateway.reference !== payment.id ||
    gateway.status !== "succeeded" ||
    gateway.amountCents !== payment.amountCents
  ) {
    log.error(
      { ...data, paymentId: payment.id },
      "the gateway's payment does not match ours — refund NOT requested",
    );
    return "mismatch";
  }

  const amountCents =
    gateway.amountCents - gateway.refundedCents - state.dueCents;
  if (amountCents <= 0) {
    log.info(
      { ...data, paymentId: payment.id, refundedCents: gateway.refundedCents },
      "already refunded at the gateway — its event records it",
    );
    return "nothing_due";
  }

  const refund = await provider.refundPayment(
    gateway.id,
    amountCents,
    `refund:${payment.id}:${gateway.refundedCents}`,
  );
  log.info(
    { ...data, paymentId: payment.id, refundId: refund.id, amountCents },
    "refund requested",
  );
  return "requested";
}
