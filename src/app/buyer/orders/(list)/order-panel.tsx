/**
 * The side panel's content for one of the buyer's orders (D10-A1; matrix: order.view; DESIGN.md → "My orders
 * (table → side panel), Order detail (mode + payment status per sub-order)"). Presentational and read-only: it shows
 * exactly what `getOrder` answers — when it was placed, the order's status and payment badge, one SubOrderCard per
 * supplier (mode, status, payment on platform sub-orders, lines, amounts, the next step — shared with the
 * confirmation page), the delivery location as copied at checkout (rule 8) and the order's amounts as placed.
 *
 * No pro-forma yet: its PDF, the download route and "the invoice link in the order detail" are D13-B1 (and a card
 * order cannot be placed before D11-B2). The buyer's order timeline is D12-A1.
 *
 * While the order is `unpaid` (`canPayOrder`) it also holds „Platite" (D11-A5) under the facts — the panel's one
 * primary button; the list page has no other.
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
import { SubOrderCard } from "@/components/domain/orders/sub-order-card";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatTime } from "@/lib/format";
import { orderPaymentBadgeOf } from "@/lib/orders/confirmation";
import { canPayOrder } from "@/lib/orders/pay";
import type { OrderDetail } from "@/lib/schemas/order";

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

export function OrderPanel({ order }: { order: OrderDetail }) {
  const p = useTranslations("buyerOrders.panel");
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
      </dl>
      {canPayOrder(order) ? <PayOrderButton orderId={order.id} /> : null}

      <section aria-labelledby="order-sub-orders" className={SECTION}>
        <h3 id="order-sub-orders" className="text-base font-medium">
          {p("subOrders")}
        </h3>
        {order.subOrders.map((subOrder) => (
          <SubOrderCard
            key={subOrder.id}
            subOrder={subOrder}
            headingLevel="h3"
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
