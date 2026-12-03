/**
 * The `payment.event` processor (D11-B2d; decision 012 §6; CLAUDE.md security rules: dedupe by event id, check amount
 * and currency). Enqueued by the payment callback route after the gateway's signature held (D11-B2c).
 *
 * The payload is untrusted (rule 11: any web code could enqueue a job), so it is only a pointer: the processor asks
 * the GATEWAY for the payment as it is now (`GET /payments/{id}`, outside any transaction) and acts on that answer —
 * never on the event's own status or amount. This also makes the order of events irrelevant: a late `failed` event
 * for a payment the gateway reports `succeeded` records a receipt, not a failure.
 *
 * Then ONE transaction (worker login):
 *   1. our payment = the gateway's `reference`; unknown → logged, nothing written (nothing to attach an event to);
 *   2. `payment_events` row — a repeated event id is a no-op (unique index), so a retried or replayed event never
 *      books twice;
 *   3. the gateway's payment must be OURS: same provider id (when we have one), same amount, same currency —
 *      otherwise logged as an error and nothing changes;
 *   4. by the gateway's status:
 *      - `requires_card` → nothing yet;
 *      - `declined`      → the attempt is `failed` (the buyer may press "Platite" again);
 *      - `succeeded`     → the attempt is `succeeded`, the `order_payments` receipt (exactly its amount) and its
 *                          audit entry, `app.recompute_order()`; and when the order is now `paid`, every non-cancelled
 *                          platform sub-order gets `supplier.submit` and the `supplier-new-sub-order` e-mail
 *                          (APPLIED.md D9-B1: platform sub-orders only after payment). This runs once per order —
 *                          only the first success is booked — and both processors re-check the sub-order anyway.
 *        A second successful payment for an order that already has one cannot be recorded (one `succeeded` per
 *        order): logged as an error — the money goes back with the refunds of D12-B1.
 * A gateway that does not answer throws → pg-boss retries (PAYMENT_EVENT_RETRY).
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  orderPayments,
  orders,
  paymentEvents,
  payments,
  subOrders,
} from "@/server/db/schema";
import { withSystemTx, type Tx } from "@/server/db/tx";
import { recordSystemAudit } from "@/server/domain/audit";
import { getLogger } from "@/server/logger";
import {
  httpPaymentProvider,
  type PaymentProvider,
  type ProviderPayment,
} from "@/server/payments/gateway-client";
import { enqueue } from "./enqueue";
import { SUPPLIER_SUBMIT_RETRY, type Payload } from "./queues";

const log = getLogger("payment-event");

/** What the processor did — logged, and asserted by the tests. */
export type PaymentEventOutcome =
  | "unknown_payment"
  | "duplicate"
  | "mismatch"
  | "waiting"
  | "failed"
  | "succeeded"
  | "already_recorded"
  | "second_success";

export type PaymentEventDeps = {
  provider?: Pick<PaymentProvider, "getPayment">;
};

export async function processPaymentEvent(
  data: Payload<"payment.event">,
  { provider = httpPaymentProvider }: PaymentEventDeps = {},
): Promise<PaymentEventOutcome> {
  // Outside any transaction (rule 11). A GatewayError is thrown on: pg-boss tries again.
  const gateway = await provider.getPayment(data.paymentId);
  const reference = z.uuid().safeParse(gateway?.reference);
  if (!gateway || gateway.id !== data.paymentId || !reference.success) {
    log.warn(data, "payment event for a payment the gateway does not know");
    return "unknown_payment";
  }

  const outcome = await withSystemTx((tx) =>
    applyGatewayState(tx, data.eventId, reference.data, gateway),
  );
  const logged = { ...data, ourPaymentId: reference.data, outcome };
  if (outcome === "mismatch" || outcome === "second_success") {
    log.error(logged, "payment event NOT applied — check this payment");
  } else {
    log.info(logged, "payment event processed");
  }
  return outcome;
}

async function applyGatewayState(
  tx: Tx,
  eventId: string,
  paymentId: string,
  gateway: ProviderPayment,
): Promise<PaymentEventOutcome> {
  const [payment] = await tx
    .select()
    .from(payments)
    .where(eq(payments.id, paymentId));
  if (!payment) return "unknown_payment";

  const [event] = await tx
    .insert(paymentEvents)
    .values({
      paymentId: payment.id,
      providerEventId: eventId,
      type: `payment.${gateway.status}`,
      // Only events whose signature held are enqueued (the callback route, D11-B2c).
      signatureValid: true,
      amountCents: gateway.amountCents,
      // The gateway's payment as it answered (ids, status, amount — never card data: the gateway has none to give).
      raw: gateway,
    })
    .onConflictDoNothing({ target: paymentEvents.providerEventId })
    .returning({ id: paymentEvents.id });
  if (!event) return "duplicate";

  if (
    (payment.providerRef !== null && payment.providerRef !== gateway.id) ||
    payment.amountCents !== gateway.amountCents ||
    payment.currency !== gateway.currency
  ) {
    return "mismatch";
  }

  if (gateway.status === "requires_card") return "waiting";

  if (gateway.status === "declined") {
    await tx
      .update(payments)
      .set({ status: "failed", providerRef: gateway.id, updatedAt: sql`now()` })
      .where(
        and(eq(payments.id, payment.id), ne(payments.status, "succeeded")),
      );
    return "failed";
  }

  // succeeded
  if (payment.status === "succeeded") return "already_recorded";
  const [other] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.orderId, payment.orderId),
        eq(payments.status, "succeeded"),
      ),
    );
  if (other) return "second_success";

  await tx
    .update(payments)
    .set({
      status: "succeeded",
      providerRef: gateway.id,
      updatedAt: sql`now()`,
    })
    .where(eq(payments.id, payment.id));
  await tx.insert(orderPayments).values({
    orderId: payment.orderId,
    buyerOrgId: payment.buyerOrgId,
    type: "receipt",
    amountCents: payment.amountCents,
    paymentId: payment.id,
  });
  await recordSystemAudit(tx, {
    action: "payment.receipt",
    entityType: "payment",
    entityId: payment.id,
    after: {
      orderId: payment.orderId,
      amountCents: payment.amountCents,
      currency: payment.currency,
      providerRef: gateway.id,
    },
  });
  await tx.execute(sql`select app.recompute_order(${payment.orderId})`);

  const [order] = await tx
    .select({ paymentStatus: orders.paymentStatus })
    .from(orders)
    .where(eq(orders.id, payment.orderId));
  if (order?.paymentStatus === "paid") {
    await submitPaidSubOrders(tx, payment.orderId);
  }
  return "succeeded";
}

/** Platform sub-orders go to their suppliers only once paid (decision 012 §7); their e-mail goes with them. */
async function submitPaidSubOrders(tx: Tx, orderId: string): Promise<void> {
  const subs = await tx
    .select({ id: subOrders.id })
    .from(subOrders)
    .where(
      and(
        eq(subOrders.orderId, orderId),
        eq(subOrders.mode, "platform"),
        ne(subOrders.status, "cancelled"),
      ),
    );
  for (const { id } of subs) {
    await enqueue(tx, "email.send", {
      template: "supplier-new-sub-order",
      id,
    });
    await enqueue(
      tx,
      "supplier.submit",
      { subOrderId: id },
      SUPPLIER_SUBMIT_RETRY,
    );
  }
}
