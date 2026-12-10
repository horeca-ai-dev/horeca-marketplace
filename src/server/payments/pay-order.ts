/**
 * payOrder — the buyer's "Platite" (D11-B2; matrix: payment.payByCard; decision 012 §6). Contract:
 * `src/lib/schemas/payment.ts`. `placeOrder` calls `startCardPayment` right after the order commits.
 *
 * Takes the ACTOR, not a transaction, like `placeOrder`: it calls the gateway (`createPayment`, 2.5 s) — an external
 * call, which must not run inside a transaction (rule 11) — so it runs in three steps:
 *   1. a transaction finds what is still to pay (money.ts) and the attempt to use: the newest `created` / `pending`
 *      payment of the order with exactly that amount, or a new `created` row. A per-order lock serialises two clicks,
 *      so the second one sees the first one's attempt;
 *   2. no transaction: the gateway is asked with the attempt's own idempotency key — for an attempt that already
 *      exists it answers the SAME gateway payment, so the buyer can never pay twice for one attempt;
 *   3. a transaction marks a `created` attempt `pending` with the gateway's payment id (the only payment update the
 *      web login may make, policy `payments_update`). Everything after that is the worker's (D11-B2d).
 * The gateway not answering is not an error: the order stays as it is and the buyer gets `unavailable`.
 *
 * An attempt the gateway reports `declined` is left for the worker (its event marks it `failed`) and a NEW attempt
 * is started — and so is one the gateway answers with ANOTHER payment than the one the attempt holds (the gateway lost
 * it: mock-services keeps payments in memory, so after a restart the same Idempotency-Key opens a new payment; paid,
 * it could never be booked, because the worker matches events by the attempt's payment id — issue 271); one it reports `succeeded` means the order is paid and only the worker has not recorded it yet →
 * 409 NOTHING_TO_PAY ("refresh"). An older open attempt with a different amount (a platform part was cancelled in the
 * meantime) is not reused; it expires with D15-B0.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { env } from "@/env.core";
import {
  payOrderSchema,
  type PayOrderInput,
  type PayOrderResult,
} from "@/lib/schemas/payment";
import { orderPayments, orders, payments, subOrders } from "@/server/db/schema";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound } from "@/server/domain/errors";
import {
  amountDueCents,
  outstandingCents,
  paidCents,
} from "@/server/domain/money";
import { assertCan } from "@/server/domain/policy";
import { getLogger } from "@/server/logger";
import {
  GatewayError,
  httpPaymentProvider,
  type PaymentProvider,
  type ProviderPayment,
} from "./gateway-client";

const log = getLogger("payments");

/** Where the gateway POSTs its signed events (the route handler of D11-B2c). */
export const PAYMENT_CALLBACK_PATH = "/api/payments/callback";

/**
 * The callback address sent to the gateway: PAYMENT_CALLBACK_URL when set (on the servers the web container's
 * internal address — the public staging URL is behind basic auth), otherwise APP_URL + the path.
 */
export function paymentCallbackUrl(): string {
  return (
    env.PAYMENT_CALLBACK_URL ??
    new URL(PAYMENT_CALLBACK_PATH, env.APP_URL).toString()
  );
}

export type PaymentDeps = { provider?: PaymentProvider };

/** One payment attempt as the gateway is asked about it. */
type Attempt = {
  orderId: string;
  paymentId: string;
  idempotencyKey: string;
  amountCents: number;
  status: "created" | "pending";
  /** The gateway's payment id the attempt holds; `null` until the gateway first answered. */
  providerRef: string | null;
  orderNumber: string;
};

const nothingToPay = () =>
  new Conflict("Nothing is left to pay by card for this order.", {
    reason: "NOTHING_TO_PAY",
  });

export async function payOrder(
  actor: Actor,
  rawInput: PayOrderInput,
  deps: PaymentDeps = {},
): Promise<PayOrderResult> {
  assertCan(actor, "payment.payByCard");
  // A malformed id is "no such order" (404), like getOrder — not a Validation error.
  const parsed = payOrderSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  return startCardPayment(actor, parsed.data.orderId, deps);
}

/**
 * Starts (or picks up) the card payment of one of the actor's orders. The caller has checked the policy. NotFound for
 * an order that is not the actor's; Conflict NOTHING_TO_PAY when nothing is left to pay.
 */
export async function startCardPayment(
  actor: Actor,
  orderId: string,
  { provider = httpPaymentProvider }: PaymentDeps = {},
): Promise<PayOrderResult> {
  let attempt = await openAttempt(actor, orderId, { reuse: true });
  let answer = await askGateway(provider, attempt);
  if (
    answer?.status === "declined" ||
    (answer &&
      attempt.providerRef !== null &&
      answer.id !== attempt.providerRef)
  ) {
    attempt = await openAttempt(actor, orderId, { reuse: false });
    answer = await askGateway(provider, attempt);
  }
  if (answer?.status === "succeeded") throw nothingToPay();
  if (!answer || answer.status !== "requires_card") {
    return { status: "unavailable" };
  }

  if (attempt.status === "created") {
    const providerRef = answer.id;
    await withTx(actor, (tx) =>
      tx
        .update(payments)
        .set({ status: "pending", providerRef, updatedAt: sql`now()` })
        .where(
          and(
            eq(payments.id, attempt.paymentId),
            eq(payments.status, "created"),
          ),
        ),
    );
  }
  return { status: "redirect", redirectUrl: answer.hostedUrl };
}

/** Step 1: what is still to pay, and the attempt that pays it (an open one with that amount, or a new one). */
async function openAttempt(
  actor: Actor,
  orderId: string,
  { reuse }: { reuse: boolean },
): Promise<Attempt> {
  return withTx(actor, async (tx) => {
    // Two clicks on the same order run one after the other: the second one finds the first one's attempt.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`pay:${orderId}`}))`,
    );
    const [order] = await tx
      .select({ number: orders.number })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.buyerOrgId, actor.orgId)));
    if (!order) throw new NotFound();

    const subs = await tx
      .select({
        mode: subOrders.mode,
        status: subOrders.status,
        grossCents: subOrders.grossCents,
      })
      .from(subOrders)
      .where(eq(subOrders.orderId, orderId));
    const received = await tx
      .select({
        type: orderPayments.type,
        amountCents: orderPayments.amountCents,
      })
      .from(orderPayments)
      .where(eq(orderPayments.orderId, orderId));
    const amountCents = outstandingCents(
      amountDueCents(
        subs.map((s) => ({
          mode: s.mode,
          cancelled: s.status === "cancelled",
          grossCents: s.grossCents,
        })),
      ),
      paidCents(received),
    );
    if (amountCents === 0) throw nothingToPay();

    if (reuse) {
      const [open] = await tx
        .select({
          id: payments.id,
          idempotencyKey: payments.idempotencyKey,
          status: payments.status,
          providerRef: payments.providerRef,
        })
        .from(payments)
        .where(
          and(
            eq(payments.orderId, orderId),
            inArray(payments.status, ["created", "pending"]),
            eq(payments.amountCents, amountCents),
          ),
        )
        .orderBy(desc(payments.createdAt), desc(payments.id))
        .limit(1);
      if (open) {
        return {
          orderId,
          paymentId: open.id,
          idempotencyKey: open.idempotencyKey,
          amountCents,
          status: open.status === "created" ? "created" : "pending",
          providerRef: open.providerRef,
          orderNumber: order.number,
        };
      }
    }

    const [created] = await tx
      .insert(payments)
      .values({
        orderId,
        buyerOrgId: actor.orgId,
        idempotencyKey: randomUUID(),
        amountCents,
      })
      .returning({ id: payments.id, idempotencyKey: payments.idempotencyKey });
    return {
      orderId,
      paymentId: created!.id,
      idempotencyKey: created!.idempotencyKey,
      amountCents,
      status: "created",
      providerRef: null,
      orderNumber: order.number,
    };
  });
}

/** Step 2: the gateway's payment for this attempt, or `null` when it did not answer (logged). */
async function askGateway(
  provider: PaymentProvider,
  attempt: Attempt,
): Promise<ProviderPayment | null> {
  try {
    const answer = await provider.createPayment(
      {
        amountCents: attempt.amountCents,
        reference: attempt.paymentId,
        // The order's payment return page (D10-A3): it waits for the worker to record the payment, then sends the
        // buyer on to the confirmation (or shows a declined card). The gateway appends `?payment=…&status=…`.
        returnUrl: new URL(
          `/kupac/porudzbine/${attempt.orderId}/placanje`,
          env.APP_URL,
        ).toString(),
        callbackUrl: paymentCallbackUrl(),
        description: attempt.orderNumber,
      },
      attempt.idempotencyKey,
    );
    // Our own reference and amount must come back: anything else is not the payment we asked for.
    if (
      answer.reference !== attempt.paymentId ||
      answer.amountCents !== attempt.amountCents
    ) {
      throw new GatewayError("the gateway answered a different payment");
    }
    return answer;
  } catch (error) {
    if (!(error instanceof GatewayError)) throw error;
    log.warn(
      { paymentId: attempt.paymentId, reason: error.message },
      "card payment not started: no usable answer from the gateway",
    );
    return null;
  }
}
