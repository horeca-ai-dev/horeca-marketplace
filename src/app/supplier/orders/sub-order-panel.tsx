/**
 * The side panel's content for one of the supplier's sub-orders (D10-A1; matrix: subOrder.view). Presentational and
 * read-only: it shows exactly what `getSubOrder` answers — the badges, the lines and amounts as checkout stored them,
 * the buyer and the delivery address as copied at checkout (rule 8). Nothing of the order, no other supplier's lines,
 * no pro-forma (decision 9.5). The legal status transitions and the history timeline come with D12-A1.
 *
 * No "use client": the page renders it on the server as the SidePanel's children. No arithmetic: `BigInt()` is a type
 * conversion for MoneyText.
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AmountRows } from "@/components/domain/cart/cart-page-view";
import { OrderLines } from "@/components/domain/orders/order-lines";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatTime } from "@/lib/format";
import { paymentBadgeOf } from "@/lib/orders/confirmation";
import type { SubOrderDetail } from "@/lib/schemas/order";

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";
const SECTION = "flex flex-col gap-2 border-t border-border pt-4";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={FACT_ROW}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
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
          <Fact label={p("cancelReason")}>{subOrder.cancelReason}</Fact>
        ) : null}
      </dl>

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
    </div>
  );
}
