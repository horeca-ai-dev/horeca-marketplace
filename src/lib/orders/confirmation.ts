/**
 * What the order confirmation page shows (D9-A2), decided from an `OrderDetail` (the D10-B1 contract). Pure, no
 * React, no arithmetic: every amount comes from the contract as checkout stored it.
 *
 *   nextStepOf        the one sentence under a sub-order: what happens now, per mode — or why it was cancelled
 *   paymentBadgeOf    the payment status shown on a sub-order, if any (also the supplier's list and panel, D10-A1)
 *   orderPaymentBadgeOf  the same for a whole order (the buyer's order list and panel, D10-A1)
 *   summaryRowsOf     the rows of the summary, in order
 *
 * Decisions (D9-A2):
 *   - The card / direct split is "as placed": the contract's `platformGrossCents` / `directGrossCents` (checkout's
 *     sums), not re-added here, so a later cancellation does not change it — like the order's totals. A row whose
 *     amount is 0 is left out (an order without a platform part has nothing charged to a card).
 *   - A payment badge only on a `platform` sub-order (the contract gives `null` for `direct`: the buyer pays the
 *     supplier outside the platform). `not_applicable` is hidden (DESIGN.md → Badges). On a cancelled sub-order only
 *     "refund in progress" is worth saying; "unpaid" or "paid" there would only confuse.
 */
import type {
  OrderDetail,
  OrderPaymentStatus,
  OrderSubOrder,
} from "@/lib/schemas/order";

export type NextStep =
  | { kind: "direct" }
  | { kind: "platform" }
  | { kind: "cancelled"; reason: string | null };

export function nextStepOf(subOrder: OrderSubOrder): NextStep {
  if (subOrder.status === "cancelled") {
    return { kind: "cancelled", reason: subOrder.cancelReason };
  }
  return { kind: subOrder.mode };
}

/** Also takes a supplier's `SubOrderListItem` / `SubOrderDetail`: only the mode, the status and the payment count. */
export function paymentBadgeOf(
  subOrder: Pick<OrderSubOrder, "mode" | "status" | "paymentStatus">,
): OrderPaymentStatus | null {
  const status = subOrder.paymentStatus;
  if (subOrder.mode !== "platform" || status === null) return null;
  if (status === "not_applicable") return null;
  if (subOrder.status === "cancelled" && status !== "refund_due") return null;
  return status;
}

/**
 * The payment status shown on a whole order (the buyer's order list and panel, D10-A1) — the order-level twin of
 * `paymentBadgeOf`. `orders.payment_status` covers the platform part only, so `not_applicable` (direct-only, or
 * every platform part cancelled) is hidden; on a cancelled order only "refund in progress" is worth saying.
 */
export function orderPaymentBadgeOf(
  order: Pick<OrderDetail, "status" | "paymentStatus">,
): OrderPaymentStatus | null {
  const status = order.paymentStatus;
  if (status === "not_applicable") return null;
  if (order.status === "cancelled" && status !== "refund_due") return null;
  return status;
}

export type SummaryRowKey = "net" | "vat" | "card" | "direct" | "gross";

export type SummaryRow = { key: SummaryRowKey; cents: number };

export function summaryRowsOf(order: OrderDetail): SummaryRow[] {
  const rows: SummaryRow[] = [
    { key: "net", cents: order.netCents },
    { key: "vat", cents: order.vatCents },
  ];
  if (order.platformGrossCents > 0) {
    rows.push({ key: "card", cents: order.platformGrossCents });
  }
  if (order.directGrossCents > 0) {
    rows.push({ key: "direct", cents: order.directGrossCents });
  }
  rows.push({ key: "gross", cents: order.grossCents });
  return rows;
}
