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
 * One primary button: „Pogledajte porudžbinu" (the order list with this order's panel open). There is no „Platite
 * ponovo" yet: a new payment for the same order is D11-B2's. The amount is the contract's `platformGrossCents`
 * (the card part as placed) — nothing is added up here.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { openHref } from "@/components/domain/data-table/table-url";
import { PaymentRefresh } from "@/components/domain/orders/payment-refresh";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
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
  order: Pick<OrderDetail, "id" | "number" | "platformGrossCents">;
  kind: Exclude<PaymentReturnKind, "paid">;
}) {
  const t = useTranslations("checkout.paymentReturn");
  const key = TEXT_KEY[kind];
  const amount = formatMoney(BigInt(order.platformGrossCents));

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
        <Button asChild variant="primary">
          <Link href={openHref(ORDERS_HREF, "", order.id)}>
            {t("viewOrder")}
          </Link>
        </Button>
      </div>
    </>
  );
}
