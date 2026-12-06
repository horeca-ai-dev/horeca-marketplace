/**
 * The `payment.expire` processor (D15-B0; decision 012 §6) — scheduled by the worker every 5 minutes. A card part not
 * paid PAYMENT_EXPIRY_MINUTES after the order was placed is cancelled; EVERY such part, also those placed before this
 * job existed (decided 01.12.2026, APPLIED.md).
 *
 *   1. due orders: payment status `unpaid`, placed before the cutoff, with a platform sub-order that can still be
 *      cancelled (pending / confirmed); oldest first, at most EXPIRY_BATCH per run. Direct sub-orders are never touched.
 *   2. the GATEWAY first, outside any transaction (rule 11), for every attempt that reached it (`providerRef`, still
 *      open): a late success is booked exactly as a payment event books it (`applyGatewayPayment`) and nothing is
 *      cancelled; no answer → the order waits for the next run (never cancelled blind).
 *   3. otherwise ONE worker transaction under the order's `pay:` lock (the "Platite" button takes it too): read again —
 *      still unpaid, and no open attempt the gateway was not asked about (the buyer just pressed "Platite" again → next
 *      run) — then each live platform sub-order goes through `app.system_cancel_sub_order(id, 'payment_expired')`
 *      (reversals, event, `recompute_order`; rule 10) and gets its status e-mail; the open attempts become `expired`.
 *
 * Idempotent: a cancelled sub-order is a no-op in the SQL function and a paid order is not selected. A payment that
 * succeeds AFTER the cancellation is still booked by `payment.event`; the order is then `refund_due` and the money goes
 * back (D12-B1).
 */
import { and, asc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { SystemCancelReason } from "@/lib/schemas/order";
import { orders, payments, subOrders } from "@/server/db/schema";
import { withSystemTx, type Tx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import {
  httpPaymentProvider,
  type PaymentProvider,
} from "@/server/payments/gateway-client";
import { applyGatewayPayment } from "./payment-event";
import { afterSystemCancel } from "./supplier-submit";

const log = getLogger("payment-expire");

export const PAYMENT_EXPIRE_CRON = "*/5 * * * *";
export const PAYMENT_EXPIRY_MINUTES = 30;
export const EXPIRY_BATCH = 100;

const PAYMENT_EXPIRED: SystemCancelReason = "payment_expired";
/** Sub-order statuses `system_cancel_sub_order` can still cancel. */
const CANCELLABLE = ["pending", "confirmed"] as const;
/** Attempts that may still turn into money: the buyer was sent to the gateway (or is about to be). */
const OPEN = ["created", "pending"] as const;

/** What happened to one due order — logged, and counted for the tests. */
export type ExpiryOutcome =
  /** its card part was cancelled */
  | "expired"
  /** the gateway had taken the money: booked, nothing cancelled */
  | "paid_late"
  /** the gateway reports something that does not fit our attempt (see payment-event.ts): nothing changed */
  | "needs_check"
  /** the gateway did not answer: next run */
  | "gateway_unanswered"
  /** an attempt appeared after the gateway was asked: next run */
  | "new_attempt"
  /** paid or cancelled meanwhile */
  | "not_due";

export type PaymentExpireResult = Record<ExpiryOutcome, number>;

export type PaymentExpireOptions = {
  provider?: Pick<PaymentProvider, "getPayment">;
  now?: Date;
  /** Only these orders (tests; the scheduled job looks at every order). */
  orderIds?: readonly string[];
};

export async function processPaymentExpire({
  provider = httpPaymentProvider,
  now = new Date(),
  orderIds,
}: PaymentExpireOptions = {}): Promise<PaymentExpireResult> {
  const cutoff = new Date(now.getTime() - PAYMENT_EXPIRY_MINUTES * 60_000);
  const due = await withSystemTx((tx) =>
    tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.paymentStatus, "unpaid"),
          lt(orders.placedAt, cutoff),
          sql`exists (select 1 from sub_orders s where s.order_id = ${orders.id} and s.mode = 'platform' and s.status in ('pending', 'confirmed'))`,
          orderIds ? inArray(orders.id, [...orderIds]) : undefined,
        ),
      )
      .orderBy(asc(orders.placedAt))
      .limit(EXPIRY_BATCH),
  );

  const result: PaymentExpireResult = {
    expired: 0,
    paid_late: 0,
    needs_check: 0,
    gateway_unanswered: 0,
    new_attempt: 0,
    not_due: 0,
  };
  for (const { id } of due) {
    // One order's failure (e.g. a booking that collided with a payment event) never stops the others.
    try {
      const outcome = await expireOrder(id, provider, cutoff);
      result[outcome] += 1;
      if (outcome === "needs_check") {
        log.error(
          { orderId: id },
          "payment expiry: the gateway's payment does not fit ours — check this order",
        );
      } else if (outcome !== "not_due") {
        log.info({ orderId: id, outcome }, "payment expiry");
      }
    } catch (err) {
      log.error(
        { orderId: id, err },
        "payment expiry failed for this order; next run tries again",
      );
    }
  }
  return result;
}

async function expireOrder(
  orderId: string,
  provider: Pick<PaymentProvider, "getPayment">,
  cutoff: Date,
): Promise<ExpiryOutcome> {
  const reached = await withSystemTx((tx) => openAttempts(tx, orderId));

  // 2. The gateway is the truth (rule 11: outside any transaction).
  const asked = new Set<string>();
  for (const attempt of reached) {
    let gateway;
    try {
      gateway = await provider.getPayment(attempt.providerRef!);
    } catch (err) {
      log.warn(
        { orderId, err },
        "payment expiry: the gateway did not answer; the order waits for the next run",
      );
      return "gateway_unanswered";
    }
    asked.add(attempt.id);
    if (gateway?.status !== "succeeded") continue;
    const outcome = await withSystemTx(async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, attempt.id));
      return applyGatewayPayment(tx, payment!, gateway);
    });
    return outcome === "succeeded" || outcome === "already_recorded"
      ? "paid_late"
      : "needs_check";
  }

  // 3. Cancel, under the order's payment lock.
  return withSystemTx(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`pay:${orderId}`}))`,
    );
    const [order] = await tx
      .select({
        paymentStatus: orders.paymentStatus,
        placedAt: orders.placedAt,
      })
      .from(orders)
      .where(eq(orders.id, orderId));
    if (!order || order.paymentStatus !== "unpaid" || order.placedAt >= cutoff)
      return "not_due";
    const open = await openAttempts(tx, orderId);
    if (open.some((attempt) => !asked.has(attempt.id))) return "new_attempt";

    const live = await tx
      .select({ id: subOrders.id })
      .from(subOrders)
      .where(
        and(
          eq(subOrders.orderId, orderId),
          eq(subOrders.mode, "platform"),
          inArray(subOrders.status, [...CANCELLABLE]),
        ),
      );
    for (const { id } of live) {
      await tx.execute(
        sql`select app.system_cancel_sub_order(${id}::uuid, ${PAYMENT_EXPIRED})`,
      );
      await afterSystemCancel(tx, id);
    }
    await tx
      .update(payments)
      .set({ status: "expired", updatedAt: sql`now()` })
      .where(
        and(eq(payments.orderId, orderId), inArray(payments.status, [...OPEN])),
      );
    return live.length > 0 ? "expired" : "not_due";
  });
}

/** The order's open attempts that reached the gateway (an attempt without `providerRef` never sent the buyer there). */
function openAttempts(tx: Tx, orderId: string) {
  return tx
    .select({ id: payments.id, providerRef: payments.providerRef })
    .from(payments)
    .where(
      and(
        eq(payments.orderId, orderId),
        isNotNull(payments.providerRef),
        inArray(payments.status, [...OPEN]),
      ),
    );
}
