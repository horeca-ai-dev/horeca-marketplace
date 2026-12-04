/**
 * The badges of one card payment attempt in the admin's order panel (D13-A2). Pure, no React.
 *
 * Every attempt shows its own status (`cardPayment` badge: created / pending → „Čeka uplatu", succeeded → „Plaćeno",
 * failed / cancelled / expired). An attempt with anything refunded also shows the `refunded` badge with that amount
 * („Vraćeno 5,00 €", DESIGN.md → Badges) — next to „Plaćeno", because a refund can be partial: both facts are true.
 */
import type { OrderPaymentAttempt, PaymentStatus } from "@/lib/schemas/payment";

export type PaymentAttemptBadge =
  { status: PaymentStatus } | { status: "refunded"; amountCents: number };

export function paymentAttemptBadgesOf(
  attempt: Pick<OrderPaymentAttempt, "status" | "refundedCents">,
): PaymentAttemptBadge[] {
  const badges: PaymentAttemptBadge[] = [{ status: attempt.status }];
  if (attempt.refundedCents > 0) {
    badges.push({ status: "refunded", amountCents: attempt.refundedCents });
  }
  return badges;
}
