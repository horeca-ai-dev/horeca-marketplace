/**
 * What the payment return page shows (D10-A3, D16-A1; DESIGN.md → Key layouts → "Payment return / status"), decided
 * from the order as `getOrder` answers it, its card payment attempts as `getOrderPayments` answers them (D16-B1) and
 * the gateway's `?status=` / `&reason=` in the return URL. Pure, no React.
 *
 * The query string is a HINT, never proof: anyone can type it. Only what the worker wrote from the gateway's SIGNED
 * event counts — `order.paymentStatus` and the attempts' `status` / `failureCode`. So the hint never makes an order
 * look paid, and it never hides a failed attempt; it only says what the database cannot know yet: that the buyer is
 * back while the newest attempt is still open.
 *
 *   paid          → `paid`         the page sends the buyer to the order confirmation
 *   refund_due    → `refund_due`
 *   not_applicable, or the order is cancelled → `nothing_due`   no platform part, or it was cancelled
 *   unpaid, by the newest attempt:
 *     failed                      → `declined`    with its `failureCode` (none known → `card_declined`)
 *     open (created / pending)    → by the hint:
 *        `processing`             → `processing`  the bank has not answered yet: the page waits and refreshes
 *        `succeeded`              → `confirming`  the gateway accepted the card: we wait for the event, refreshing
 *        `declined`               → `declined`    the worker has not processed the event yet; the reason is the
 *                                                 hint's `reason` when it is a code we know, else `card_declined`
 *        none / unknown           → `unpaid`      opened by hand, or the buyer left the card page
 *     none, cancelled or expired  → `unpaid`      whatever the hint says: nothing is waiting for an answer
 *
 * Two things no read can tell (ADR 015): whether an open attempt waits for a 3-D Secure confirmation or for the bank
 * (the gateway's `step` is not stored), and which attempt a return URL belongs to (the gateway's id is not exposed).
 * So a page opened by hand while the bank still works says `unpaid`, and an old return URL opened again while a new
 * attempt is open repeats the old text until that attempt ends. „Platite" leads to the same payment in both cases.
 */
import type { OrderDetail } from "@/lib/schemas/order";
import {
  CARD_FAILURE_CODES,
  type CardFailureCode,
  type OrderPaymentAttempt,
} from "@/lib/schemas/payment";

export const PAYMENT_RETURN_KINDS = [
  "paid",
  "confirming",
  "processing",
  "declined",
  "unpaid",
  "refund_due",
  "nothing_due",
] as const;
export type PaymentReturnKind = (typeof PAYMENT_RETURN_KINDS)[number];

/** What the page draws: every kind but `paid`, which the route redirects. */
export type ShownPaymentReturn =
  | { kind: Exclude<PaymentReturnKind, "paid" | "declined"> }
  | { kind: "declined"; reason: CardFailureCode };
export type PaymentReturn = { kind: "paid" } | ShownPaymentReturn;

type Attempt = Pick<OrderPaymentAttempt, "status" | "failureCode">;

/** The text for a failed attempt without a reason we know is the plain declined card's. */
const NO_KNOWN_REASON: CardFailureCode = "card_declined";

function knownReason(value: unknown): CardFailureCode {
  return CARD_FAILURE_CODES.find((code) => code === value) ?? NO_KNOWN_REASON;
}

/**
 * Why the order's last card payment failed — for every screen with „Platite" (the confirmation page, the buyer's
 * order panel): the reason of the NEWEST attempt when that one failed and the order is still unpaid, else `null`
 * (never paid, an attempt is open, or nothing is left to pay). `attempts` is oldest first, as `getOrderPayments`
 * answers.
 */
export function failedPaymentReasonOf(
  order: Pick<OrderDetail, "status" | "paymentStatus">,
  attempts: readonly Attempt[],
): CardFailureCode | null {
  if (order.paymentStatus !== "unpaid" || order.status === "cancelled")
    return null;
  const newest = attempts.at(-1);
  if (newest?.status !== "failed") return null;
  return newest.failureCode ?? NO_KNOWN_REASON;
}

export function paymentReturnOf(
  order: Pick<OrderDetail, "status" | "paymentStatus">,
  attempts: readonly Attempt[],
  hint: { status?: unknown; reason?: unknown },
): PaymentReturn {
  if (order.paymentStatus === "paid") return { kind: "paid" };
  if (order.paymentStatus === "refund_due") return { kind: "refund_due" };
  if (order.paymentStatus === "not_applicable" || order.status === "cancelled")
    return { kind: "nothing_due" };

  const failed = failedPaymentReasonOf(order, attempts);
  if (failed) return { kind: "declined", reason: failed };

  const newest = attempts.at(-1);
  const open = newest?.status === "created" || newest?.status === "pending";
  if (!open) return { kind: "unpaid" };
  if (hint.status === "processing") return { kind: "processing" };
  if (hint.status === "succeeded") return { kind: "confirming" };
  if (hint.status === "declined")
    return { kind: "declined", reason: knownReason(hint.reason) };
  return { kind: "unpaid" };
}
