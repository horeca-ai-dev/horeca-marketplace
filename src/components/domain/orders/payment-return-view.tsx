/**
 * The payment return / status page, drawn from an `OrderDetail` and what `paymentReturnOf` decided (D10-A3;
 * DESIGN.md → Key layouts → "Payment return / status"). Presentational: it reads nothing. A paid order never gets
 * here — the route sends it to the order confirmation.
 *
 *   confirming   the gateway said "succeeded"; we wait for the signed callback (PaymentRefresh re-reads the page)
 *   declined     the gateway said "declined"            ┐ both with the 30-minute sentence
 *   unpaid       nothing said, the order is not paid    ┘
 *   refund_due · nothing_due   one calm sentence
 *
 * One primary button per view. `declined` and `unpaid` (only ever an `unpaid` order — `canPayOrder` checks it again):
 * „Platite ponovo" / „Platite" (D11-A5, PayOrderButton) is the primary, „Pogledajte porudžbinu" (the order list with
 * this order's panel open) secondary. Every other kind: „Pogledajte porudžbinu" is the primary. Not while
 * `confirming`: the card was accepted, and a second payment would only answer NOTHING_TO_PAY. The amount is the
 * contract's `platformGrossCents` (the card part as placed) — nothing is added up here.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { openHref } from "@/components/domain/data-table/table-url";
import { PayOrderButton } from "@/components/domain/orders/pay-order-button";
import { PaymentRefresh } from "@/components/domain/orders/payment-refresh";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { canPayOrder } from "@/lib/orders/pay";
import type { PaymentReturnKind } from "@/lib/orders/payment-return";
import type { OrderDetail } from "@/lib/schemas/order";

const ORDERS_HREF = "/buyer/orders";

const TEXT_KEY = {
  confirming: "confirming",
  declined: "declined",
  unpaid: "unpaid",
  refund_due: "refundDue",
  nothing_due: "nothingDue",
} as const;

export function PaymentReturnView({
  order,
  kind,
}: {
  order: Pick<
    OrderDetail,
    "id" | "number" | "platformGrossCents" | "paymentStatus"
  >;
  kind: Exclude<PaymentReturnKind, "paid">;
}) {
  const t = useTranslations("checkout.paymentReturn");
  const key = TEXT_KEY[kind];
  const amount = formatMoney(BigInt(order.platformGrossCents));
  const payable =
    (kind === "declined" || kind === "unpaid") && canPayOrder(order);

  return (
    <>
      <PageHeader
        title={t(`${key}.title`)}
        description={t("description", { number: order.number })}
      />
      <div
        data-slot="payment-return"
        data-kind={kind}
        className="flex max-w-[70ch] flex-col items-start gap-4"
      >
        <p role={kind === "confirming" ? "status" : undefined}>
          {t(`${key}.text`, { amount })}
        </p>
        {kind === "declined" || kind === "unpaid" ? (
          <p className="text-sm text-muted-foreground">{t("expiry")}</p>
        ) : null}
        {kind === "confirming" ? <PaymentRefresh /> : null}
        {payable ? (
          <PayOrderButton orderId={order.id} again={kind === "declined"} />
        ) : null}
        <Button asChild variant={payable ? "secondary" : "primary"}>
          <Link href={openHref(ORDERS_HREF, "", order.id)}>
            {t("viewOrder")}
          </Link>
        </Button>
      </div>
    </>
  );
}
