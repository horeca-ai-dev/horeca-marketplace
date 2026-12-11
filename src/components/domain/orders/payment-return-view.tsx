/**
 * The payment return / status page, drawn from an `OrderDetail` and what `paymentReturnOf` decided (D10-A3, D16-A1;
 * DESIGN.md → Key layouts → "Payment return / status"). Presentational: it reads nothing. A paid order never gets
 * here — the route sends it to the order confirmation.
 *
 *   confirming   the gateway accepted the card; we wait for the signed event   ┐ PaymentRefresh re-reads the page
 *   processing   the bank has not answered yet (the timeout card)              ┘ every 2 s until the result is in
 *   declined     why (one text per `CardFailureCode`) and „Platite ponovo"
 *   unpaid       nothing said, the order is not paid: „Platite"
 *   refund_due · nothing_due   one calm sentence
 *
 * Nothing on screen moves when a waiting state turns into its result (DESIGN.md, same section): the message block
 * keeps a minimum height that fits the longest text, „Pogledajte porudžbinu" (secondary; the order list with this
 * order's panel open) is always the first button, and the pay button — the view's one green (D11-A5, PayOrderButton;
 * only ever on an `unpaid` order, `canPayOrder` checks it again) — appears after it: to its right, or under it at
 * 360 px. Not while waiting: the card may still be accepted, and a second payment would lead to the same one. The
 * refresh note comes last. The message block is one live region (`role="status"`) that stays mounted across the
 * re-read, so the result is announced. No spinner: DESIGN.md allows none for page content.
 *
 * The amount is the contract's `platformGrossCents` (the card part as placed) — nothing is added up here.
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
import type { ShownPaymentReturn } from "@/lib/orders/payment-return";
import type { OrderDetail } from "@/lib/schemas/order";

const ORDERS_HREF = "/kupac/porudzbine";

/**
 * Room for the longest result (insufficient funds + the expiry line): about 176 px at 360 px, about 128 px from
 * `md`, so nothing moves when a waiting state gets its result. (`sm` is 360 px here — it was used as if it were
 * a tablet width, which left a phone with the short block; D20-A1.)
 */
const MESSAGE = "flex min-h-44 flex-col gap-4 md:min-h-32";

export function PaymentReturnView({
  order,
  shown,
}: {
  order: Pick<
    OrderDetail,
    "id" | "number" | "platformGrossCents" | "paymentStatus"
  >;
  shown: ShownPaymentReturn;
}) {
  const t = useTranslations("checkout.paymentReturn");
  const { kind } = shown;
  const key =
    kind === "declined"
      ? (`declined.${shown.reason}` as const)
      : kind === "refund_due"
        ? "refundDue"
        : kind === "nothing_due"
          ? "nothingDue"
          : kind;
  const amount = formatMoney(BigInt(order.platformGrossCents));
  const waiting = kind === "confirming" || kind === "processing";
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
        data-reason={kind === "declined" ? shown.reason : undefined}
        className="flex max-w-[70ch] flex-col items-start gap-4"
      >
        <div role="status" className={MESSAGE}>
          <p>{t(`${key}.text`, { amount })}</p>
          {kind === "processing" || kind === "declined" || kind === "unpaid" ? (
            <p className="text-sm text-muted-foreground">{t("expiry")}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <Button asChild variant="secondary">
            <Link href={openHref(ORDERS_HREF, "", order.id)}>
              {t("viewOrder")}
            </Link>
          </Button>
          {payable ? (
            <PayOrderButton orderId={order.id} again={kind === "declined"} />
          ) : null}
        </div>
        {waiting ? <PaymentRefresh /> : null}
      </div>
    </>
  );
}
