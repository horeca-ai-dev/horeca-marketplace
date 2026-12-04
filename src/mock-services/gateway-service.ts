/**
 * The mock card gateway's operations (D10-B3b, decision 012 §6; contract `gateway-types.ts`): payments in memory,
 * the two test cards, the signed callback with retries, the admin replay. State is lost on restart, like the stock
 * API's.
 *
 * Card numbers: `payWithCard` uses the number to pick the outcome and forgets it — it is never stored, logged or
 * put into an event (CLAUDE.md "Security").
 *
 * Callback: one event per completed payment, POSTed to the payment's `callbackUrl` with the `Gateway-Signature`
 * header (HMAC-SHA256 over `<t>.<raw body>`). A non-2xx answer or a network error is retried after the configured
 * delays (default 0 s, 5 s, 30 s = three attempts); our platform answers non-2xx while it does not know the payment
 * yet, and the retry covers that. Every attempt is signed anew with the current time; the event id stays the same.
 *
 * Refunds (D12-B1): a succeeded payment can be refunded in parts up to its amount; each refund is made at once and
 * sends its own `refund.succeeded` event the same way.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Logger } from "@/server/logger";
import {
  TEST_CARDS,
  type CreatePaymentInput,
  type Gateway,
  type GatewayEvent,
  type GatewayPayment,
  type GatewayPaymentStatus,
  type GatewayRefund,
  type PayWithCardResult,
  type RefundResult,
  type ReplayResult,
} from "./gateway-types";

export type GatewayOptions = {
  /** The gateway's public base URL as the buyer's browser reaches it; `hostedUrl` = this + `/gateway/pay/{id}`. */
  publicUrl: string;
  /** Signs every event (PAYMENT_WEBHOOK_SECRET, shared with our platform's callback route). */
  webhookSecret: string;
  log: Logger;
  /** Waits before each delivery attempt of one event; the default is 0 s, 5 s, 30 s (three attempts). */
  retryDelaysMs?: readonly number[];
  /** Injected for tests; the global `fetch` by default. */
  fetch?: typeof fetch;
  /** Injected for tests; `Date.now` by default. */
  now?: () => number;
};

/** A repeated Idempotency-Key with a DIFFERENT request (a payment, or a refund of the same payment): the API answers 409. */
export class IdempotencyConflict extends Error {}

export const DEFAULT_RETRY_DELAYS_MS = [0, 5_000, 30_000] as const;
/** One delivery attempt may take this long before it counts as failed. */
export const CALLBACK_TIMEOUT_MS = 5_000;

type StoredPayment = {
  id: string;
  status: GatewayPaymentStatus;
  input: CreatePaymentInput;
  createdAt: Date;
  completedAt: Date | null;
  refunds: GatewayRefund[];
};

/** `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` — the `Gateway-Signature` header. */
export function signatureHeader(
  secret: string,
  unixSeconds: number,
  rawBody: string,
): string {
  const v1 = createHmac("sha256", secret)
    .update(`${unixSeconds}.${rawBody}`)
    .digest("hex");
  return `t=${unixSeconds},v1=${v1}`;
}

/** Spaces and dashes are allowed between the digits, as people type them. */
const normalizeCard = (cardNumber: string) => cardNumber.replace(/[\s-]/g, "");

/** Opaque, unguessable ids (the payment id protects the hosted page): letters, digits, `_` and `-` only. */
const newId = (prefix: "pay" | "evt" | "re") =>
  `${prefix}_${randomBytes(18).toString("base64url")}`;

const hashOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : undefined;

export function createGateway(options: GatewayOptions): Gateway {
  const payments = new Map<string, StoredPayment>();
  /** Idempotency-Key → the payment and a hash of the request it was created with. */
  const byKey = new Map<string, { paymentId: string; requestHash: string }>();
  /** `<paymentId> <Idempotency-Key>` → the refund and a hash of the request it was created with. */
  const byRefundKey = new Map<
    string,
    { refund: GatewayRefund; requestHash: string }
  >();
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const base = options.publicUrl.replace(/\/+$/, "");
  let lastEvent: { event: GatewayEvent; callbackUrl: string } | null = null;

  const refundedOf = (p: StoredPayment) =>
    p.refunds.reduce((sum, r) => sum + r.amountCents, 0);

  const view = (p: StoredPayment): GatewayPayment => ({
    id: p.id,
    status: p.status,
    amountCents: p.input.amountCents,
    currency: p.input.currency,
    reference: p.input.reference,
    description: p.input.description,
    returnUrl: p.input.returnUrl,
    hostedUrl: `${base}/gateway/pay/${p.id}`,
    createdAt: p.createdAt.toISOString(),
    completedAt: p.completedAt?.toISOString() ?? null,
    refundedCents: refundedOf(p),
    refunds: p.refunds.map((r) => ({ ...r })),
  });

  const redirectOf = (p: StoredPayment): string => {
    const url = new URL(p.input.returnUrl);
    url.searchParams.set("payment", p.id);
    url.searchParams.set("status", p.status);
    return url.toString();
  };

  /** One attempt: signed now, 2xx = delivered. Never throws. */
  async function attempt(event: GatewayEvent, callbackUrl: string) {
    const body = JSON.stringify(event);
    try {
      const res = await fetchFn(callbackUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Gateway-Signature": signatureHeader(
            options.webhookSecret,
            Math.floor(now() / 1000),
            body,
          ),
        },
        body,
        signal: AbortSignal.timeout(CALLBACK_TIMEOUT_MS),
        redirect: "manual",
      });
      // The receiver's body is not needed; release the connection.
      await res.body?.cancel();
      return { delivered: res.ok, status: res.status };
    } catch (err: unknown) {
      return {
        delivered: false,
        status: null,
        error: err instanceof Error ? err.name : "error",
      };
    }
  }

  /** Every attempt after its delay until one is delivered. Logs ids and statuses only — never the body. */
  async function deliver(
    event: GatewayEvent,
    callbackUrl: string,
  ): Promise<boolean> {
    for (const [index, delay] of delays.entries()) {
      await sleep(delay);
      const result = await attempt(event, callbackUrl);
      const line = {
        eventId: event.id,
        paymentId: event.data.paymentId,
        attempt: index + 1,
        ...result,
      };
      if (result.delivered) {
        options.log.info(line, "callback delivered");
        return true;
      }
      options.log.warn(line, "callback not delivered");
    }
    options.log.error(
      { eventId: event.id, paymentId: event.data.paymentId },
      "callback gave up after the last attempt",
    );
    return false;
  }

  return {
    createPayment(input, idempotencyKey) {
      const requestHash = hashOf(input);
      const known = byKey.get(idempotencyKey);
      if (known) {
        if (known.requestHash !== requestHash) throw new IdempotencyConflict();
        return view(payments.get(known.paymentId)!);
      }
      const payment: StoredPayment = {
        id: newId("pay"),
        status: "requires_card",
        input: { ...input },
        createdAt: new Date(now()),
        completedAt: null,
        refunds: [],
      };
      payments.set(payment.id, payment);
      byKey.set(idempotencyKey, { paymentId: payment.id, requestHash });
      options.log.info(
        { paymentId: payment.id, amountCents: input.amountCents },
        "payment created",
      );
      return view(payment);
    },

    getPayment(id) {
      const payment = payments.get(id);
      return payment ? view(payment) : undefined;
    },

    payWithCard(id, cardNumber): PayWithCardResult {
      const payment = payments.get(id);
      if (!payment) return { outcome: "not_found" };
      // Completed once: the same answer again, nothing changes and no second event.
      if (payment.status !== "requires_card")
        return {
          outcome: "completed",
          status: payment.status,
          redirectUrl: redirectOf(payment),
        };
      const card = normalizeCard(cardNumber);
      const status =
        card === TEST_CARDS.success
          ? "succeeded"
          : card === TEST_CARDS.declined
            ? "declined"
            : null;
      if (!status) return { outcome: "invalid_card" };

      payment.status = status;
      payment.completedAt = new Date(now());
      const event: GatewayEvent = {
        id: newId("evt"),
        type: status === "succeeded" ? "payment.succeeded" : "payment.failed",
        created: payment.completedAt.toISOString(),
        data: {
          paymentId: payment.id,
          reference: payment.input.reference,
          status,
          amountCents: payment.input.amountCents,
          currency: payment.input.currency,
        },
      };
      lastEvent = { event, callbackUrl: payment.input.callbackUrl };
      options.log.info(
        { paymentId: payment.id, status, eventId: event.id },
        "payment completed",
      );
      // The buyer is redirected at once; the callback (with its retries) runs on its own.
      void deliver(event, payment.input.callbackUrl);
      return {
        outcome: "completed",
        status,
        redirectUrl: redirectOf(payment),
      };
    },

    refundPayment(paymentId, input, idempotencyKey): RefundResult {
      const payment = payments.get(paymentId);
      if (!payment) return { outcome: "not_found" };
      const keyOf = `${paymentId} ${idempotencyKey}`;
      const requestHash = hashOf(input);
      const known = byRefundKey.get(keyOf);
      if (known) {
        if (known.requestHash !== requestHash) throw new IdempotencyConflict();
        return { outcome: "refunded", refund: { ...known.refund } };
      }
      if (payment.status !== "succeeded")
        return { outcome: "not_refundable", reason: "not_paid" };
      if (input.amountCents > payment.input.amountCents - refundedOf(payment))
        return { outcome: "not_refundable", reason: "exceeds_remaining" };

      const refund: GatewayRefund = {
        id: newId("re"),
        paymentId,
        status: "succeeded",
        amountCents: input.amountCents,
        currency: payment.input.currency,
        createdAt: new Date(now()).toISOString(),
      };
      payment.refunds.push(refund);
      byRefundKey.set(keyOf, { refund, requestHash });
      const event: GatewayEvent = {
        id: newId("evt"),
        type: "refund.succeeded",
        created: refund.createdAt,
        data: {
          paymentId,
          refundId: refund.id,
          reference: payment.input.reference,
          status: "succeeded",
          amountCents: refund.amountCents,
          currency: refund.currency,
        },
      };
      lastEvent = { event, callbackUrl: payment.input.callbackUrl };
      options.log.info(
        {
          paymentId,
          refundId: refund.id,
          amountCents: refund.amountCents,
          eventId: event.id,
        },
        "payment refunded",
      );
      void deliver(event, payment.input.callbackUrl);
      return { outcome: "refunded", refund: { ...refund } };
    },

    async replayLastCallback(): Promise<ReplayResult> {
      if (!lastEvent) return { outcome: "nothing_to_replay" };
      const { event, callbackUrl } = lastEvent;
      const result = await attempt(event, callbackUrl);
      options.log.info(
        { eventId: event.id, ...result },
        "callback replayed by the admin",
      );
      return {
        outcome: "replayed",
        eventId: event.id,
        delivered: result.delivered,
      };
    },
  };
}
