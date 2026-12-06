/**
 * The side panel's content for one of the buyer's orders (D10-A1; matrix: order.view; DESIGN.md → "My orders
 * (table → side panel), Order detail (mode + payment status per sub-order)"). Presentational and read-only: it shows
 * exactly what `getOrder` answers — when it was placed, the order's status and payment badge, one SubOrderCard per
 * supplier (mode, status, payment on platform sub-orders, lines, amounts, the next step — shared with the
 * confirmation page), the delivery location as copied at checkout (rule 8) and the order's amounts as placed.
 *
 * The pro-forma (D13-B1): an order with a card part has one; its PDF opens from the download route once the worker
 * has rendered it (`pdfReady`), until then the panel says it is being prepared.
 *
 * Each card carries „Otkažite ovaj dio" (SubOrderActions, D12-A1) while the state machine lets the buyer cancel it
 * (a pending sub-order) — a secondary button; the reason is asked in a dialog. Under it, the sub-order's history as
 * a StepperTimeline (`getOrder`'s `history`, #244: oldest first, by side) — the component the supplier's panel uses;
 * a sub-order without events gets none.
 *
 * While the order is `unpaid` (`canPayOrder`) it also holds „Platite" (D11-A5) under the facts — the panel's one
 * primary button; the list page has no other. When the order's last card payment failed (`failedReason`, D16-A1:
 * `failedPaymentReasonOf`) a sentence above it says why — the return page's text for that reason — and the button
 * is „Platite ponovo".
 *
 * No "use client": the page renders it on the server as the SidePanel's children (the button is a client component).
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  DeliveryAddress,
  OrderAmounts,
} from "@/components/domain/orders/order-amounts";
import { PayOrderButton } from "@/components/domain/orders/pay-order-button";
import { StepperTimeline } from "@/components/domain/orders/stepper-timeline";
import { SubOrderActions } from "@/components/domain/orders/sub-order-actions";
import { SubOrderCard } from "@/components/domain/orders/sub-order-card";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { orderPaymentBadgeOf } from "@/lib/orders/confirmation";
import { invoicePath } from "@/lib/orders/invoice-path";
import { canPayOrder } from "@/lib/orders/pay";
import { machineStateOf } from "@/lib/orders/sub-order-actions";
import type { OrderDetail } from "@/lib/schemas/order";
import type { CardFailureCode } from "@/lib/schemas/payment";
import { TEXT_LINK } from "@/components/domain/text-link";

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";
const SECTION = "flex flex-col gap-3 border-t border-border pt-4";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={FACT_ROW}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function OrderPanel({
  order,
  failedReason = null,
}: {
  order: OrderDetail;
  /** Why the newest card payment failed, if it did and the order is still unpaid. */
  failedReason?: CardFailureCode | null;
}) {
  const p = useTranslations("buyerOrders.panel");
  const declined = useTranslations("checkout.paymentReturn.declined");
  const timeline = useTranslations("subOrderTimeline");
  const placedAt = new Date(order.placedAt);
  const payment = orderPaymentBadgeOf(order);

  return (
    <div
      data-slot="order-panel"
      data-status={order.status}
      className="flex flex-col gap-4 text-sm"
    >
      <dl className="flex flex-col gap-2">
        <Fact label={p("placed")}>
          {p("placedAt", {
            date: formatDate(placedAt),
            time: formatTime(placedAt),
          })}
        </Fact>
        <Fact label={p("status")}>
          <StatusBadge entity="order" status={order.status} />
        </Fact>
        {payment ? (
          <Fact label={p("payment")}>
            <StatusBadge entity="orderPayment" status={payment} />
          </Fact>
        ) : null}
        {order.proforma ? (
          <Fact label={p("proforma")}>
            {order.proforma.pdfReady ? (
              <a
                href={invoicePath(order.id)}
                target="_blank"
                rel="noopener"
                className={TEXT_LINK}
              >
                {p("proformaDownload", { number: order.proforma.number })}
              </a>
            ) : (
              <span className="text-muted-foreground">
                {p("proformaPending", { number: order.proforma.number })}
              </span>
            )}
          </Fact>
        ) : null}
      </dl>
      {canPayOrder(order) ? (
        <div data-slot="order-pay" className="flex flex-col gap-3">
          {failedReason ? (
            <p>
              {declined(`${failedReason}.text`, {
                amount: formatMoney(BigInt(order.platformGrossCents)),
              })}
            </p>
          ) : null}
          <PayOrderButton orderId={order.id} again={failedReason !== null} />
        </div>
      ) : null}

      <section aria-labelledby="order-sub-orders" className={SECTION}>
        <h3 id="order-sub-orders" className="text-base font-medium">
          {p("subOrders")}
        </h3>
        {order.subOrders.map((subOrder) => (
          <SubOrderCard
            key={subOrder.id}
            subOrder={subOrder}
            headingLevel="h4"
            actions={
              <SubOrderActions
                subOrderId={subOrder.id}
                number={subOrder.number}
                state={machineStateOf(subOrder)}
                side="buyer"
                className="mt-4"
              />
            }
            timeline={
              subOrder.history.length > 0 ? (
                <StepperTimeline
                  events={subOrder.history}
                  label={timeline("label", { number: subOrder.number })}
                />
              ) : undefined
            }
          />
        ))}
      </section>

      <section aria-labelledby="order-delivery" className={SECTION}>
        <h3 id="order-delivery" className="text-base font-medium">
          {p("delivery")}
        </h3>
        <DeliveryAddress delivery={order.delivery} />
      </section>

      <section aria-labelledby="order-amounts" className={SECTION}>
        <h3 id="order-amounts" className="text-base font-medium">
          {p("amounts")}
        </h3>
        <OrderAmounts order={order} />
      </section>
    </div>
  );
}
