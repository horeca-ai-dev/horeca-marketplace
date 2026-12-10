/**
 * Card payment of an order's platform part — the contract between the order screens (the "Platite" button) and the
 * payment services (D11-B2, `src/server/payments/pay-order.ts`). Written first (D11-B2a) so the button can be built
 * while the gateway integration is written. Decision 012 §6; matrix: payment.payByCard.
 *
 * How a card payment runs:
 *   1. The checkout (`placeOrder`) tries to start the payment right after the order commits and answers
 *      `paymentRedirectUrl` — the gateway's hosted card page. If the gateway did not answer in time, it is `null`.
 *   2. The order page shows "Platite" while the order's `paymentStatus` is `unpaid`. The button calls `payOrder`,
 *      which starts the payment (or picks up the attempt still open, with the same amount — the buyer never pays
 *      twice) and answers where to send the buyer.
 *   3. The gateway sends the buyer back to the order's payment return page `/kupac/porudzbine/{id}/placanje` (D10-A3)
 *      and, separately, a signed callback; the worker records the payment and the order becomes `paid` a moment
 *      later — the return page waits for that ("Čekamo potvrdu"), then goes on to the confirmation; a declined card
 *      is shown there too.
 *
 * Card numbers are entered only on the gateway's page — never in our app (CLAUDE.md security rules).
 * Shared by UI and server (CLAUDE.md rule 13). Unknown keys are rejected.
 */
import { z } from "zod";

/**
 * Pay the platform part of one of the buyer's own orders. Another buyer's order, an unknown or a malformed id → 404.
 * Nothing left to pay (already paid, no platform part, every platform part cancelled) → 409 `NOTHING_TO_PAY`.
 */
export const payOrderSchema = z.strictObject({
  orderId: z.uuid(),
});
export type PayOrderInput = z.input<typeof payOrderSchema>;

/**
 * `redirect` — send the buyer to `redirectUrl` (the gateway's hosted card page, an absolute URL).
 * `unavailable` — the gateway did not answer in time; nothing changed for the buyer: show a short message and let
 *                 them press "Platite" again later.
 */
export type PayOrderResult =
  { status: "redirect"; redirectUrl: string } | { status: "unavailable" };

// ───────────────────────── an order's card payments (read-only) ─────────────────────────

/** `payments.status` (012 §6): `created → pending → succeeded | failed | cancelled | expired`. */
export const PAYMENT_STATUSES = [
  "created",
  "pending",
  "succeeded",
  "failed",
  "cancelled",
  "expired",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/**
 * Why the gateway declined a card payment (D16-B1; the gateway's outcome contract: README → "Mock card gateway: test
 * cards and outcomes"). Kept on a `failed` attempt as `failureCode`:
 *   card_declined          the card was declined (the plain declined test card)
 *   insufficient_funds     not enough money on the card
 *   authentication_failed  the buyer did not pass the bank's 3-D Secure confirmation
 *   processing_error       the bank could not process the payment
 *   timeout                the bank did not answer in time
 * `null` on a failed attempt: the gateway gave no reason we know (or the attempt failed before D16-B1).
 */
export const CARD_FAILURE_CODES = [
  "card_declined",
  "insufficient_funds",
  "authentication_failed",
  "processing_error",
  "timeout",
] as const;
export type CardFailureCode = (typeof CARD_FAILURE_CODES)[number];

/**
 * The card payment attempts of one order (matrix: payment.view — the buyer its own orders, the platform all). Read by
 * the admin's order panel (D13-A2). Another buyer's, an unknown or a malformed order → 404; an order without any
 * attempt (direct only, or not paid yet) → an empty list.
 */
export const getOrderPaymentsSchema = z.strictObject({
  orderId: z.uuid(),
});
export type GetOrderPaymentsInput = z.input<typeof getOrderPaymentsSchema>;

/** One attempt as `payments` holds it — never the gateway's reference or the idempotency key. */
export type OrderPaymentAttempt = {
  id: string;
  status: PaymentStatus;
  amountCents: number;
  /** Σ refunds of this attempt so far (only a `succeeded` attempt can have any). */
  refundedCents: number;
  /** Why the gateway declined it — only on a `failed` attempt, and `null` when the gateway gave no known reason. */
  failureCode: CardFailureCode | null;
  /** When the attempt was started. */
  createdAt: string;
};

export type OrderPayments = {
  /** Oldest first. */
  attempts: OrderPaymentAttempt[];
};
