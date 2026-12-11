/**
 * The side panel's content for one of the supplier's sub-orders (D10-A1, D12-A1; matrix: subOrder.view; DESIGN.md →
 * "Supplier sub-order detail"). It shows exactly what `getSubOrder` answers — the badges, the lines and amounts as
 * checkout stored them, the buyer and the delivery address as copied at checkout (rule 8), and last the history as a
 * StepperTimeline. Nothing of the order, no other supplier's lines, no pro-forma (decision 9.5).
 *
 * Under the facts: the status buttons (SubOrderActions, D12-A1) — only what the state machine allows the supplier
 * now; the next step is the panel's one green button. A cancel reason the system stored as a code is shown in words.
 *
 * No "use client": the page renders it on the server as the SidePanel's children (the buttons are a client
 * component). No arithmetic: `BigInt()` is a type conversion for MoneyText.
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AmountRows } from "@/components/domain/cart/cart-page-view";
import { OrderLines } from "@/components/domain/orders/order-lines";
import { StepperTimeline } from "@/components/domain/orders/stepper-timeline";
import { SubOrderActions } from "@/components/domain/orders/sub-order-actions";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatTime } from "@/lib/format";
import { systemCancelReasonOf } from "@/lib/orders/cancel-reason";
import { paymentBadgeOf } from "@/lib/orders/confirmation";
import { machineStateOf } from "@/lib/orders/sub-order-actions";
import type { SubOrderDetail } from "@/lib/schemas/order";

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";
const SECTION = "flex flex-col gap-2 border-t border-border pt-4";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={FACT_ROW}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function SubOrderPanel({ subOrder }: { subOrder: SubOrderDetail }) {
  const t = useTranslations();
  const p = useTranslations("supplierOrders.panel");
  const placedAt = new Date(subOrder.createdAt);
  const payment = paymentBadgeOf(subOrder);
  const { buyer, delivery } = subOrder;
  const contact = [delivery.contact_name, delivery.contact_phone]
    .filter(Boolean)
    .join(", ");
  const systemReason = systemCancelReasonOf(subOrder.cancelReason);

  return (
    <div
      data-slot="sub-order-panel"
      data-mode={subOrder.mode}
      data-status={subOrder.status}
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
          <StatusBadge entity="subOrder" status={subOrder.status} />
        </Fact>
        <Fact label={p("mode")}>
          <StatusBadge entity="purchaseMode" status={subOrder.mode} />
        </Fact>
        {payment ? (
          <Fact label={p("payment")}>
            <StatusBadge entity="orderPayment" status={payment} />
          </Fact>
        ) : null}
        <Fact label={p("submission")}>
          <StatusBadge
            entity="submission"
            status={subOrder.supplierSubmission}
          />
        </Fact>
        {subOrder.status === "cancelled" && subOrder.cancelReason ? (
          <Fact label={p("cancelReason")}>
            {systemReason
              ? t(`subOrderCancelReason.${systemReason}`)
              : subOrder.cancelReason}
          </Fact>
        ) : null}
      </dl>
      <SubOrderActions
        subOrderId={subOrder.id}
        number={subOrder.number}
        state={machineStateOf(subOrder)}
        side="supplier"
      />

      <section aria-labelledby="sub-order-lines" className={SECTION}>
        <h3 id="sub-order-lines" className="text-base font-medium">
          {p("lines")}
        </h3>
        <OrderLines
          lines={subOrder.lines}
          label={p("linesLabel", {
            number: subOrder.number,
          })}
        />
        <AmountRows
          amounts={subOrder}
          labels={{
            net: t("cart.group.net"),
            vat: t("cart.group.vat"),
            gross: t("cart.group.gross"),
          }}
          className="ml-auto w-full max-w-xs"
        />
      </section>

      <section aria-labelledby="sub-order-buyer" className={SECTION}>
        <h3 id="sub-order-buyer" className="text-base font-medium">
          {p("buyer")}
        </h3>
        <address className="not-italic">
          {buyer.legal_name}
          <br />
          {p("taxId", { taxId: buyer.tax_id })}
          {buyer.vat_number ? (
            <>
              <br />
              {p("vatNumber", {
                vatNumber: buyer.vat_number,
              })}
            </>
          ) : null}
          <br />
          {buyer.address_line}, {buyer.postal_code} {buyer.city}
        </address>
      </section>

      <section aria-labelledby="sub-order-delivery" className={SECTION}>
        <h3 id="sub-order-delivery" className="text-base font-medium">
          {p("delivery")}
        </h3>
        <address className="not-italic">
          {delivery.label}
          <br />
          {delivery.address_line}, {delivery.postal_code} {delivery.city}
          {contact ? (
            <>
              <br />
              {p("contact", { contact })}
            </>
          ) : null}
        </address>
      </section>

      <section aria-labelledby="sub-order-history" className={SECTION}>
        <h3 id="sub-order-history" className="text-base font-medium">
          {t("subOrderTimeline.title")}
        </h3>
        <StepperTimeline
          events={subOrder.history}
          label={t("subOrderTimeline.label", { number: subOrder.number })}
        />
      </section>
    </div>
  );
}
