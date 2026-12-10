/**
 * The side panel's content for one order in the admin's list (D12-A2; matrix: order.view — the platform reads every
 * order). Presentational and read-only: it shows exactly what `getOrder` answers — when it was placed, the buyer as
 * copied at checkout, the order's status and payment badge, one SubOrderCard per supplier (without the buyer-facing
 * next step: only a cancellation reason), the delivery location (rule 8) and the order's amounts as placed. Same
 * layout as the buyer's order panel (kupac/porudzbine/(list)/order-panel.tsx), without „Platite".
 *
 * „Predračun" is the buyer panel's row, copied: the pro-forma's number as a link to the PDF (`invoicePath`; the route
 * also serves the platform) once the worker has rendered it (`pdfReady`), until then the text that it is being
 * prepared. An order without a platform part has no pro-forma and no row.
 *
 * Last, the card payment attempts from `getOrderPayments` (D13-A2; matrix: payment.view): one fact row per attempt,
 * oldest first — when it was started, its status badge (plus „Vraćeno {amount}" when anything was refunded,
 * payment-attempts.ts) and its amount. No attempt (direct only, or never paid) → one sentence.
 *
 * Each card carries „Otkažite ovaj dio" (SubOrderActions, D12-A1) while the state machine lets the platform cancel
 * it (pending or confirmed); the reason is asked in a dialog, and the domain audits it. No other admin action (refund
 * — D12-B1 part 3). Under it, the sub-order's history as a StepperTimeline (`getOrder`'s `history`, #244), as in the
 * buyer's panel. Failed supplier submissions are not flagged yet (a follow-up, TASKS.md D12-A2).
 *
 * No "use client": the page renders it on the server as the SidePanel's children.
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { MoneyText } from "@/components/domain/money-text";
import {
  DeliveryAddress,
  OrderAmounts,
} from "@/components/domain/orders/order-amounts";
import { StepperTimeline } from "@/components/domain/orders/stepper-timeline";
import { SubOrderActions } from "@/components/domain/orders/sub-order-actions";
import { SubOrderCard } from "@/components/domain/orders/sub-order-card";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { orderPaymentBadgeOf } from "@/lib/orders/confirmation";
import { invoicePath } from "@/lib/orders/invoice-path";
import { paymentAttemptBadgesOf } from "@/lib/orders/payment-attempts";
import { machineStateOf } from "@/lib/orders/sub-order-actions";
import type { OrderDetail } from "@/lib/schemas/order";
import type { OrderPaymentAttempt, OrderPayments } from "@/lib/schemas/payment";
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

/** One attempt as a fact row: the time it started, then its badge(s) and its amount (one `dd` each, spaced by the row). */
function PaymentAttempt({ attempt }: { attempt: OrderPaymentAttempt }) {
  const p = useTranslations("adminOrders.panel");
  const createdAt = new Date(attempt.createdAt);
  return (
    <div className={FACT_ROW}>
      <dt className="text-muted-foreground">
        {p("placedAt", {
          date: formatDate(createdAt),
          time: formatTime(createdAt),
        })}
      </dt>
      {paymentAttemptBadgesOf(attempt).map((badge) => (
        <dd key={badge.status}>
          {badge.status === "refunded" ? (
            <StatusBadge
              entity="cardPayment"
              status="refunded"
              values={{ amount: formatMoney(BigInt(badge.amountCents)) }}
            />
          ) : (
            <StatusBadge entity="cardPayment" status={badge.status} />
          )}
        </dd>
      ))}
      <dd>
        <MoneyText cents={BigInt(attempt.amountCents)} tabular />
      </dd>
    </div>
  );
}

export function AdminOrderPanel({
  order,
  payments,
}: {
  order: OrderDetail;
  payments: OrderPayments;
}) {
  const p = useTranslations("adminOrders.panel");
  const timeline = useTranslations("subOrderTimeline");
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

      <section aria-labelledby="order-sub-orders" className={SECTION}>
        <h3 id="order-sub-orders" className="text-base font-medium">
          {p("subOrders")}
        </h3>
        {order.subOrders.map((subOrder) => (
          <SubOrderCard
            key={subOrder.id}
            subOrder={subOrder}
            headingLevel="h4"
            nextStep="cancelReason"
            actions={
              <SubOrderActions
                subOrderId={subOrder.id}
                number={subOrder.number}
                state={machineStateOf(subOrder)}
                side="platform"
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

      <section aria-labelledby="order-payments" className={SECTION}>
        <h3 id="order-payments" className="text-base font-medium">
          {p("payments")}
        </h3>
        {payments.attempts.length > 0 ? (
          <dl className="flex flex-col gap-2">
            {payments.attempts.map((attempt) => (
              <PaymentAttempt key={attempt.id} attempt={attempt} />
            ))}
          </dl>
        ) : (
          <p>{p("noPayments")}</p>
        )}
      </section>
    </div>
  );
}
