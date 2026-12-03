/**
 * What the payment return page shows (D10-A3; DESIGN.md → Key layouts → "Payment return / status"), decided from the
 * order as `getOrder` answers it and the gateway's `?status=` in the return URL. Pure, no React.
 *
 * The `status` in the URL is a HINT, never proof: anyone can type it. Only `order.paymentStatus` — written by the
 * worker when the SIGNED callback was processed (D11-B2) — says an order is paid. So the hint can only choose
 * between two texts for an order that is still unpaid; it can never make one look paid.
 *
 *   paid          → `paid`         the page sends the buyer to the order confirmation
 *   unpaid        → `confirming`   the gateway said "succeeded": we wait for the callback (the page refreshes)
 *                   `declined`     the gateway said "declined"
 *                   `unpaid`       no (or an unknown) hint: opened by hand, or the buyer left the card page
 *   refund_due    → `refund_due`
 *   otherwise     → `nothing_due`  no platform part, or it was cancelled
 *
 * Not decided here, because no read gives it yet: the card payment's own status (`payments`) and the moment the
 * unpaid part expires (D15-B0). A new payment („Platite ponovo", D11-A5) is the view's: `declined` and `unpaid`.
 */
import type { OrderDetail } from "@/lib/schemas/order";

export const PAYMENT_RETURN_KINDS = [
  "paid",
  "confirming",
  "declined",
  "unpaid",
  "refund_due",
  "nothing_due",
] as const;
export type PaymentReturnKind = (typeof PAYMENT_RETURN_KINDS)[number];

export function paymentReturnOf(
  order: Pick<OrderDetail, "status" | "paymentStatus">,
  statusHint: unknown,
): PaymentReturnKind {
  if (order.paymentStatus === "paid") return "paid";
  if (order.paymentStatus === "refund_due") return "refund_due";
  if (order.paymentStatus === "not_applicable" || order.status === "cancelled")
    return "nothing_due";
  if (statusHint === "succeeded") return "confirming";
  if (statusHint === "declined") return "declined";
  return "unpaid";
}
