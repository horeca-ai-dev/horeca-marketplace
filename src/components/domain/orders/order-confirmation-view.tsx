/**
 * The order confirmation, drawn from an `OrderDetail` (D9-A2; DESIGN.md → Operations mode, Key layouts → Cart /
 * Checkout). Presentational: it reads nothing. The route (`/kupac/porudzbine/{id}/potvrda`) passes what `getOrder`
 * answered; the /dev preview passes the sample order.
 *
 *   header  "Porudžbina je primljena", the order number, the date and time it was placed
 *   left    one SubOrderCard per sub-order (shared with the buyer's order side panel, D10-A1)
 *   right   the delivery location as copied at checkout, the summary with the card / supplier-invoice split as
 *           on the checkout (OrderAmounts), „Nastavite kupovinu" — the view's one primary button — and
 *           „Pogledajte porudžbine" (secondary): the buyer's order list with this order's panel open (D10-A1).
 *           An `unpaid` order (the checkout lands here when the gateway did not answer, D11-B2) gets the sentence
 *           that the card part is not paid and „Platite" (D11-A5) as the primary; „Nastavite kupovinu" turns
 *           secondary. When the order's last card payment failed (`failedReason`, D16-A1: `failedPaymentReasonOf`)
 *           the sentence says why — the return page's text for that reason — and the button is „Platite ponovo".
 *
 * No sentence about a confirmation e-mail: the order e-mails are enqueued but not sent yet (jobs/email-send.ts).
 * Every amount is the contract's own (rule 7: nothing is added up here).
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  CART_LAYOUT,
  CART_SUMMARY,
} from "@/components/domain/cart/cart-page-view";
import { openHref } from "@/components/domain/data-table/table-url";
import {
  DeliveryAddress,
  OrderAmounts,
} from "@/components/domain/orders/order-amounts";
import { PayOrderButton } from "@/components/domain/orders/pay-order-button";
import { SubOrderCard } from "@/components/domain/orders/sub-order-card";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { canPayOrder } from "@/lib/orders/pay";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import type { OrderDetail } from "@/lib/schemas/order";
import type { CardFailureCode } from "@/lib/schemas/payment";

const ORDERS_HREF = "/kupac/porudzbine";

export function OrderConfirmationView({
  order,
  failedReason = null,
}: {
  order: OrderDetail;
  /** Why the newest card payment failed, if it did and the order is still unpaid. */
  failedReason?: CardFailureCode | null;
}) {
  const t = useTranslations();
  const placedAt = new Date(order.placedAt);
  const payable = canPayOrder(order);

  return (
    <>
      <PageHeader
        title={t("checkout.confirmation.title")}
        description={t("checkout.confirmation.description", {
          number: order.number,
          date: formatDate(placedAt),
          time: formatTime(placedAt),
        })}
      />
      <div className={CART_LAYOUT}>
        <div className="flex min-w-0 flex-col gap-6">
          <p className="text-sm text-muted-foreground">
            {t("checkout.confirmation.intro")}
          </p>
          {order.subOrders.map((subOrder) => (
            <SubOrderCard key={subOrder.id} subOrder={subOrder} />
          ))}
        </div>

        <aside
          aria-labelledby="confirmation-summary"
          data-slot="confirmation-summary"
          className={CART_SUMMARY}
        >
          <h2 id="confirmation-summary" className="text-lg">
            {t("checkout.summary.title")}
          </h2>
          <div className="mt-3 flex flex-col gap-1 text-sm">
            <h3 className="font-medium">{t("checkout.location.title")}</h3>
            <DeliveryAddress
              delivery={order.delivery}
              className="text-muted-foreground"
            />
          </div>

          <OrderAmounts
            order={order}
            className="mt-4 border-t border-border pt-4"
          />

          {payable ? (
            <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
              <p className="text-sm">
                {t(
                  failedReason
                    ? `checkout.paymentReturn.declined.${failedReason}.text`
                    : "checkout.paymentReturn.unpaid.text",
                  { amount: formatMoney(BigInt(order.platformGrossCents)) },
                )}
              </p>
              <PayOrderButton
                orderId={order.id}
                again={failedReason !== null}
                fullWidth
              />
            </div>
          ) : null}
          <Button
            asChild
            variant={payable ? "secondary" : "primary"}
            className={payable ? "mt-2 w-full" : "mt-4 w-full"}
          >
            <Link href={CATALOGUE_HREF}>
              {t("checkout.confirmation.continue")}
            </Link>
          </Button>
          <Button asChild variant="secondary" className="mt-2 w-full">
            <Link href={openHref(ORDERS_HREF, "", order.id)}>
              {t("checkout.confirmation.viewOrder")}
            </Link>
          </Button>
        </aside>
      </div>
    </>
  );
}
