/**
 * The side panel's content for one order in the admin's list (D12-A2; matrix: order.view — the platform reads every
 * order). Presentational and read-only: it shows exactly what `getOrder` answers — when it was placed, the buyer as
 * copied at checkout, the order's status and payment badge, one SubOrderCard per supplier (without the buyer-facing
 * next step: only a cancellation reason), the delivery location (rule 8) and the order's amounts as placed. Same
 * layout as the buyer's order panel (buyer/orders/(list)/order-panel.tsx), without „Platite".
 *
 * No admin actions (cancel, refund, status change — D12-B1 and later), no timeline (D12-A1). Failed supplier
 * submissions are not flagged yet: `getOrder` does not carry them (a follow-up, TASKS.md D12-A2).
 *
 * No "use client": the page renders it on the server as the SidePanel's children.
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  DeliveryAddress,
  OrderAmounts,
} from "@/components/domain/orders/order-amounts";
import { SubOrderCard } from "@/components/domain/orders/sub-order-card";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatTime } from "@/lib/format";
import { orderPaymentBadgeOf } from "@/lib/orders/confirmation";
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

export function AdminOrderPanel({ order }: { order: OrderDetail }) {
  const p = useTranslations("adminOrders.panel");
  const placedAt = new Date(order.placedAt);
  const payment = orderPaymentBadgeOf(order);

  return (
    <div
      data-slot="admin-order-panel"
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
        <Fact label={p("buyer")}>{order.buyer.legal_name}</Fact>
        <Fact label={p("status")}>
          <StatusBadge entity="order" status={order.status} />
        </Fact>
        {payment ? (
          <Fact label={p("payment")}>
            <StatusBadge entity="orderPayment" status={payment} />
          </Fact>
        ) : null}
      </dl>

      <section aria-labelledby="order-sub-orders" className={SECTION}>
        <h3 id="order-sub-orders" className="text-base font-medium">
          {p("subOrders")}
        </h3>
        {order.subOrders.map((subOrder) => (
          <SubOrderCard
            key={subOrder.id}
            subOrder={subOrder}
            headingLevel="h3"
            nextStep="cancelReason"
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
