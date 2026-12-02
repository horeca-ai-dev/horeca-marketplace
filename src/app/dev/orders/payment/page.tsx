/**
 * /dev/orders/payment — the payment return page (D10-A3) drawn from the sample order, without a session or a
 * database. Card checkout is off until D11-B2, so no real order can be unpaid yet: this is how its states can be
 * looked at now. Local and staging only: the /dev layout answers 404 in production.
 *
 * The same `PaymentReturnView` the real route draws, inside a plain frame (no buyer shell):
 *   ?kind=confirming (default) | declined | unpaid | refund_due | nothing_due
 * `confirming` re-reads this page every 2 s, like the real one.
 */
import { PaymentReturnView } from "@/components/domain/orders/payment-return-view";
import {
  PAYMENT_RETURN_KINDS,
  type PaymentReturnKind,
} from "@/lib/orders/payment-return";
import { SAMPLE_ORDER } from "@/lib/orders/testing/order-detail-fixture";

type Shown = Exclude<PaymentReturnKind, "paid">;

export default async function PaymentReturnPreview({
  searchParams,
}: PageProps<"/dev/orders/payment">) {
  const { kind } = await searchParams;
  const shown: Shown =
    PAYMENT_RETURN_KINDS.find((k): k is Shown => k === kind && k !== "paid") ??
    "confirming";
  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 pb-16 font-sans md:px-8">
      <PaymentReturnView order={SAMPLE_ORDER} kind={shown} />
    </main>
  );
}
