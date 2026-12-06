/**
 * The mock card gateway's contract (D10-B3a, decision 012 §6) — shared by the API and the callback (D10-B3b, Member
 * B) and the hosted card page (D10-A3, Member A), all inside mock-services. Our platform talks to the gateway only
 * over HTTP (D11-B2), never by importing this file: the gateway plays an EXTERNAL system.
 *
 *   POST /gateway/payments          API key + Idempotency-Key → GatewayPayment (with `hostedUrl`)
 *   GET  /gateway/payments/{id}     API key → GatewayPayment (with its refunds)
 *   POST /gateway/payments/{id}/refunds   API key + Idempotency-Key → GatewayRefund (D12-B1)
 *   GET  /gateway/pay/{id}          the hosted card page (D10-A3)        ┐ no key: the buyer's browser;
 *   POST /gateway/pay/{id}          the card form → payWithCard → 303    ┘ the payment id is the secret
 *                                   (and the 3-D Secure choice → completeChallenge → 303, D15-A2)
 *   GET  /gateway/admin             basic auth → a page with "replay last callback"
 *   POST /gateway/admin/replay-last-callback   basic auth
 *
 * Card numbers are entered ONLY on the hosted page; they are never stored, logged or sent anywhere (CLAUDE.md
 * "Security"). Only the test cards below exist.
 *
 * THE OUTCOME CONTRACT (D15-A2; the same table is in README → "Mock card gateway: test cards and outcomes").
 * `status` has three values and gets no more — our platform's client refuses a value it does not know. What is new
 * since D15-A2 is ADDITIVE: `failureCode` (payment and event) and `step` (payment), and `&reason=` / `status=processing`
 * in the return URL.
 *
 *   card                  hosted page                 final status / failureCode          event             return URL
 *   4242 4242 4242 4242   303 at once                 succeeded / null                    payment.succeeded ?payment=<id>&status=succeeded
 *   4000 0000 0000 0002   303 at once                 declined / card_declined            payment.failed    ?payment=<id>&status=declined
 *   4000 0000 0000 3220   303 to the challenge page   approve: succeeded / null           payment.succeeded …&status=succeeded
 *     (3-D Secure)        (step `three_d_secure`)     fail: declined / authentication_failed  payment.failed …&status=declined&reason=authentication_failed
 *   4000 0000 0000 9995   303 at once                 declined / insufficient_funds       payment.failed    …&status=declined&reason=insufficient_funds
 *   4000 0000 0000 0119   303 at once                 declined / processing_error         payment.failed    …&status=declined&reason=processing_error
 *   4000 0000 0000 0044   303 at once, NOT final      after PROCESSING_TIMEOUT_MS (10 s): payment.failed,   …&status=processing
 *     (timeout)           (step `processing`)         declined / timeout                  10 s later
 *
 * - The return URL is an unsigned hint; the truth is `GET /gateway/payments/{id}` (what the worker asks).
 * - `reason` is in the return URL only for the failures added by D15-A2; a plain declined card has none (as before).
 * - While the challenge is open or the timeout runs, the API still says `requires_card`; `step` tells them apart. No
 *   event is sent until the payment is final. A later link back from the hosted page of a timed-out payment carries
 *   `status=declined&reason=timeout`.
 */
import { z } from "zod";

/** The documented test cards (spaces are ignored). Every other number is refused as an unknown test card. */
export const TEST_CARDS = {
  success: "4242424242424242",
  declined: "4000000000000002",
  /** D15-A2: asks for a 3-D Secure confirmation on the hosted page (approve / fail) before it completes. */
  threeDSecure: "4000000000003220",
  /** D15-A2: declined at once, `insufficient_funds`. */
  insufficientFunds: "4000000000009995",
  /** D15-A2: declined at once, `processing_error`. */
  processingError: "4000000000000119",
  /** D15-A2: no result at first (`step: "processing"`); declined with `timeout` after PROCESSING_TIMEOUT_MS. */
  timeout: "4000000000000044",
} as const;

/** Why a payment is `declined` (D15-A2). `card_declined` is the plain declined card. */
export const GATEWAY_FAILURE_CODES = [
  "card_declined",
  "insufficient_funds",
  "authentication_failed",
  "processing_error",
  "timeout",
] as const;
export type GatewayFailureCode = (typeof GATEWAY_FAILURE_CODES)[number];

/**
 * Where a payment that is still `requires_card` stands (D15-A2): `card` — waiting for a card number;
 * `three_d_secure` — the 3-D Secure card was entered, waiting for approve / fail on the hosted page; `processing` —
 * the timeout card was entered, the result comes after PROCESSING_TIMEOUT_MS.
 */
export const GATEWAY_PAYMENT_STEPS = [
  "card",
  "three_d_secure",
  "processing",
] as const;
export type GatewayPaymentStep = (typeof GATEWAY_PAYMENT_STEPS)[number];

/** The form field of the 3-D Secure choice and its two values. */
export const CHALLENGE_DECISIONS = ["approve", "fail"] as const;
export type ChallengeDecision = (typeof CHALLENGE_DECISIONS)[number];

/**
 * `requires_card`: created, waiting for the buyer on the hosted page. `succeeded` / `declined`: final — a payment
 * is completed once; a second card submission changes nothing.
 */
export const GATEWAY_PAYMENT_STATUSES = [
  "requires_card",
  "succeeded",
  "declined",
] as const;
export type GatewayPaymentStatus = (typeof GATEWAY_PAYMENT_STATUSES)[number];

/** Body of `POST /gateway/payments` (what `PaymentProvider.createPayment` sends, D11-B2). Unknown keys are refused. */
export const createPaymentSchema = z.strictObject({
  /** Positive integer cents (rule 7). */
  amountCents: z.number().int().positive().max(100_000_000),
  currency: z.literal("EUR"),
  /** Our own reference — the `payments.id` of our platform; comes back in every event. */
  reference: z.string().min(1).max(64),
  /** Where the hosted page sends the buyer afterwards (`?payment=<id>&status=<status>` is appended). */
  returnUrl: z.url({ protocol: /^https?$/ }).max(2048),
  /** Where the signed events are POSTed. */
  callbackUrl: z.url({ protocol: /^https?$/ }).max(2048),
  /** Shown on the hosted page, e.g. "Porudžbina ORD-2026-000123". */
  description: z.string().min(1).max(140),
});
export type CreatePaymentInput = z.input<typeof createPaymentSchema>;

/** Body of `POST /gateway/payments/{id}/refunds` (D12-B1). Unknown keys are refused. */
export const createRefundSchema = z.strictObject({
  /** Positive integer cents, at most what is left of the payment (`amountCents - refundedCents`). */
  amountCents: z.number().int().positive().max(100_000_000),
});
export type CreateRefundInput = z.input<typeof createRefundSchema>;

/**
 * One refund of a succeeded payment (D12-B1, decision 012 §6). The mock refunds at once, so it is always
 * `succeeded`; the `refund.succeeded` event is sent when it is created. A payment may have several refunds.
 */
export type GatewayRefund = {
  /** `re_…` */
  id: string;
  paymentId: string;
  status: "succeeded";
  amountCents: number;
  currency: "EUR";
  createdAt: string;
};

/** A payment as the gateway shows it (API answers, the hosted page). Dates are ISO 8601. */
export type GatewayPayment = {
  /** `pay_…`, unguessable: it is the only thing that protects the hosted page. */
  id: string;
  status: GatewayPaymentStatus;
  /** What a `requires_card` payment waits for; `null` once it is final (D15-A2). */
  step: GatewayPaymentStep | null;
  /** Why it is `declined`; `null` otherwise (D15-A2). */
  failureCode: GatewayFailureCode | null;
  amountCents: number;
  currency: "EUR";
  reference: string;
  description: string;
  returnUrl: string;
  /** The hosted card page of this payment (absolute URL, as the buyer's browser reaches it). */
  hostedUrl: string;
  createdAt: string;
  /** When the card was accepted or declined; `null` while `requires_card`. */
  completedAt: string | null;
  /** The sum of `refunds` (0 when none). A refund never changes `status`: a refunded payment stays `succeeded`. */
  refundedCents: number;
  /** Oldest first. */
  refunds: GatewayRefund[];
};

/** What the card form gets back from `payWithCard` (D10-A3 renders or redirects on it). */
export type PayWithCardResult =
  /** Completed now (or already before — the same answer again): redirect the buyer (303) to `redirectUrl`. */
  | {
      outcome: "completed";
      status: "succeeded" | "declined";
      redirectUrl: string;
    }
  /** The 3-D Secure card (now or before): show the challenge page; `completeChallenge` finishes it. No event yet. */
  | { outcome: "challenge" }
  /**
   * The timeout card (now or before): redirect the buyer (303) to `redirectUrl` (`status=processing`) — the payment
   * is not final; it is declined with `timeout`, and its event sent, PROCESSING_TIMEOUT_MS later.
   */
  | { outcome: "processing"; redirectUrl: string }
  /** Not one of the test cards: show the form again with an error; nothing changed. */
  | { outcome: "invalid_card" }
  /** No such payment: 404. */
  | { outcome: "not_found" };

/** What the 3-D Secure choice gets back from `completeChallenge`. */
export type ChallengeResult =
  /** Completed now (or already before — the same answer again, whatever the choice): redirect the buyer (303). */
  | {
      outcome: "completed";
      status: "succeeded" | "declined";
      redirectUrl: string;
    }
  /** The payment is open but no challenge is: nothing changed. */
  | { outcome: "no_challenge" }
  | { outcome: "not_found" };

/** What `refundPayment` answers (the API maps it to 200 / 404 / 409). */
export type RefundResult =
  /** Created now, or the same refund again for a repeated Idempotency-Key with the same body. */
  | { outcome: "refunded"; refund: GatewayRefund }
  | { outcome: "not_found" }
  /** `not_paid`: the payment is not `succeeded`. `exceeds_remaining`: more than is left to refund. */
  | { outcome: "not_refundable"; reason: "not_paid" | "exceeds_remaining" };

/**
 * One signed event, POSTed to the payment's `callbackUrl` as JSON. `id` is unique per event and stays the same when
 * the event is sent again (retry or admin replay) — the receiver dedupes on it. Both kinds carry `data.paymentId`
 * (our callback route enqueues on it); the receiver asks `GET /gateway/payments/{id}` for the truth either way.
 */
export type GatewayEvent = GatewayPaymentEvent | GatewayRefundEvent;

/** A payment was completed. `amountCents` = the payment's amount. */
export type GatewayPaymentEvent = {
  /** `evt_…` */
  id: string;
  type: "payment.succeeded" | "payment.failed";
  created: string;
  data: {
    paymentId: string;
    reference: string;
    status: "succeeded" | "declined";
    /** Why it is `declined`; `null` for `succeeded` (D15-A2). */
    failureCode: GatewayFailureCode | null;
    amountCents: number;
    currency: "EUR";
  };
};

/** A refund was made (D12-B1). `amountCents` = THIS refund's amount, not the payment's. */
export type GatewayRefundEvent = {
  /** `evt_…` */
  id: string;
  type: "refund.succeeded";
  created: string;
  data: {
    paymentId: string;
    refundId: string;
    reference: string;
    status: "succeeded";
    amountCents: number;
    currency: "EUR";
  };
};

/**
 * The signature header of an event: `t=<unix seconds>,v1=<hex HMAC-SHA256(PAYMENT_WEBHOOK_SECRET, "<t>.<raw body>")>`.
 * The receiver recomputes it over the RAW body, compares in constant time and refuses an old `t` (D11-B2).
 */
export const SIGNATURE_HEADER = "Gateway-Signature";

/** What the replay answers: the event sent again, or that there is none yet. */
export type ReplayResult =
  | { outcome: "replayed"; eventId: string; delivered: boolean }
  | { outcome: "nothing_to_replay" };

/** The gateway's operations; the HTTP handlers and the hosted page call only these. */
export interface Gateway {
  /** A new payment, or the same one again for a repeated `idempotencyKey`. */
  createPayment(
    input: CreatePaymentInput,
    idempotencyKey: string,
  ): GatewayPayment;
  /** `undefined` when there is no such payment. */
  getPayment(id: string): GatewayPayment | undefined;
  /**
   * The card form's submit: a test card completes the payment (succeeded or declined) and starts the signed callback
   * (with its retries) WITHOUT waiting for it. The number is used for this decision only. The 3-D Secure card opens
   * the challenge instead, and the timeout card starts the wait (D15-A2) — neither sends an event yet.
   */
  payWithCard(id: string, cardNumber: string): PayWithCardResult;
  /**
   * The 3-D Secure choice (D15-A2): `approve` completes the payment as succeeded, `fail` as declined
   * (`authentication_failed`), and starts the signed callback like `payWithCard`.
   */
  completeChallenge(id: string, decision: ChallengeDecision): ChallengeResult;
  /**
   * Refunds part or all of a succeeded payment at once and starts the signed `refund.succeeded` callback (with its
   * retries) without waiting for it. A repeated `idempotencyKey` (per payment) with the same body gives the same
   * refund and no second event; with another body it throws `IdempotencyConflict`.
   */
  refundPayment(
    paymentId: string,
    input: CreateRefundInput,
    idempotencyKey: string,
  ): RefundResult;
  /** Sends the most recent event again (same id, new signature) and waits for the answer. */
  replayLastCallback(): Promise<ReplayResult>;
}
