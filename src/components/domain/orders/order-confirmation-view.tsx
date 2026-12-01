/**
 * The order confirmation, drawn from an `OrderDetail` (D9-A2; DESIGN.md → Operations mode, Key layouts → Cart /
 * Checkout). Presentational: it reads nothing. The route (`/buyer/orders/{id}/confirmation`) passes what `getOrder`
 * answered; the /dev preview passes the sample order.
 *
 *   header  "Porudžbina je primljena", the order number, the date and time it was placed
 *   left    one card per sub-order (a repeated item — the one place a card is allowed): the supplier, the
 *           sub-order's number, mode, status and payment badge (platform only), its lines and amounts, and one
 *           sentence on what happens next (per mode, or the cancel reason)
 *   right   the delivery location as copied at checkout, the summary with the card / supplier-invoice split as
 *           on the checkout (one right-aligned tabular column), and „Nastavite kupovinu" — the view's one primary
 *           button. There is no orders list to link to yet (D10-A1).
 *
 * No sentence about a confirmation e-mail: the order e-mails are enqueued but not sent yet (jobs/email-send.ts).
 * Every amount is the contract's own (rule 7: nothing is added up here). `BigInt()` is a type conversion for
 * MoneyText, never arithmetic.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  AmountRows,
  CART_CARD,
  CART_LAYOUT,
  CART_SUMMARY,
} from "@/components/domain/cart/cart-page-view";
import { MoneyText } from "@/components/domain/money-text";
import { PageHeader } from "@/components/domain/shell/page-header";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import {
  formatDate,
  formatMoney,
  formatNumber,
  formatTime,
} from "@/lib/format";
import {
  nextStepOf,
  paymentBadgeOf,
  summaryRowsOf,
  type SummaryRowKey,
} from "@/lib/orders/confirmation";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import type {
  OrderDetail,
  OrderLine,
  OrderSubOrder,
} from "@/lib/schemas/order";
import { cn } from "@/lib/utils";

/** The summary's labels: the checkout's own wording (DESIGN.md → fixed wording, "Checkout split"). */
const SUMMARY_LABEL = {
  net: "checkout.summary.net",
  vat: "checkout.summary.vat",
  card: "checkout.summary.card",
  direct: "checkout.summary.direct",
  gross: "checkout.summary.gross",
} as const satisfies Record<SummaryRowKey, string>;

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";

function Line({ line }: { line: OrderLine }) {
  const t = useTranslations();
  // `unit` is a plain string in the contract: a known unit has a short label, anything else is shown as stored.
  const unitKey = `catalogue.units.${line.unit}` as Parameters<typeof t>[0];
  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <div className="flex min-w-0 flex-col gap-1">
        <p>{line.name}</p>
        <p className="text-sm text-muted-foreground">
          {line.sku} ·{" "}
          {t("checkout.line.quantityPrice", {
            qty: formatNumber(line.quantity),
            unit: t.has(unitKey) ? t(unitKey) : line.unit,
            price: formatMoney(BigInt(line.unitPriceCents)),
          })}{" "}
          · {t("catalogue.list.priceNote")}
        </p>
      </div>
      <MoneyText
        cents={BigInt(line.netCents)}
        tabular
        className="shrink-0 font-medium"
      />
    </li>
  );
}

function NextStep({ subOrder }: { subOrder: OrderSubOrder }) {
  const t = useTranslations("checkout.confirmation.next");
  const step = nextStepOf(subOrder);
  const text =
    step.kind === "cancelled"
      ? step.reason
        ? t("cancelled", { reason: step.reason })
        : t("cancelledNoReason")
      : t(step.kind);
  return (
    <p
      className={cn(
        "mt-4 border-t border-border pt-3 text-sm",
        step.kind === "cancelled" && "font-medium",
      )}
    >
      {text}
    </p>
  );
}

function SubOrderCard({ subOrder }: { subOrder: OrderSubOrder }) {
  const t = useTranslations();
  const titleId = `sub-order-${subOrder.id}`;
  const payment = paymentBadgeOf(subOrder);
  return (
    <section
      aria-labelledby={titleId}
      data-slot="confirmation-sub-order"
      data-mode={subOrder.mode}
      data-status={subOrder.status}
      className={CART_CARD}
    >
      <h2 id={titleId} className="text-lg">
        {subOrder.supplierName}
      </h2>
      <dl className="mt-2 flex flex-col gap-1 text-sm">
        <div className={FACT_ROW}>
          <dt className="text-muted-foreground">
            {t("checkout.confirmation.subOrder.number")}
          </dt>
          <dd>{subOrder.number}</dd>
        </div>
        <div className={FACT_ROW}>
          <dt className="text-muted-foreground">
            {t("checkout.confirmation.subOrder.mode")}
          </dt>
          <dd>
            <StatusBadge entity="purchaseMode" status={subOrder.mode} />
          </dd>
        </div>
        <div className={FACT_ROW}>
          <dt className="text-muted-foreground">
            {t("checkout.confirmation.subOrder.status")}
          </dt>
          <dd>
            <StatusBadge entity="subOrder" status={subOrder.status} />
          </dd>
        </div>
        {payment ? (
          <div className={FACT_ROW}>
            <dt className="text-muted-foreground">
              {t("checkout.confirmation.subOrder.payment")}
            </dt>
            <dd>
              <StatusBadge entity="orderPayment" status={payment} />
            </dd>
          </div>
        ) : null}
      </dl>
      <ul
        aria-label={t("cart.lines", { name: subOrder.supplierName })}
        className="mt-3 divide-y divide-border border-y border-border"
      >
        {subOrder.lines.map((line, index) => (
          // Lines have no id in the contract; their position in the sub-order is stable.
          <Line key={index} line={line} />
        ))}
      </ul>
      <AmountRows
        amounts={subOrder}
        labels={{
          net: t("cart.group.net"),
          vat: t("cart.group.vat"),
          gross: t("cart.group.gross"),
        }}
        className="mt-3 ml-auto max-w-xs"
      />
      <NextStep subOrder={subOrder} />
    </section>
  );
}

export function OrderConfirmationView({ order }: { order: OrderDetail }) {
  const t = useTranslations();
  const placedAt = new Date(order.placedAt);
  const { delivery } = order;
  const contact = [delivery.contact_name, delivery.contact_phone]
    .filter(Boolean)
    .join(", ");
  const rows = summaryRowsOf(order);
  const amounts = rows.filter((r) => r.key === "net" || r.key === "vat");
  // The card / supplier-invoice split sits between two rules, above the total (DESIGN.md → Checkout summary).
  const parts = rows.filter((r) => r.key === "card" || r.key === "direct");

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
            <address className="text-muted-foreground not-italic">
              {delivery.label}
              <br />
              {delivery.address_line}, {delivery.postal_code} {delivery.city}
              {contact ? (
                <>
                  <br />
                  {t("checkout.confirmation.contact", { contact })}
                </>
              ) : null}
            </address>
          </div>

          <dl className="mt-4 flex flex-col gap-1 border-t border-border pt-4 text-sm">
            {amounts.map((row) => (
              <SummaryRow
                key={row.key}
                label={t(SUMMARY_LABEL[row.key])}
                cents={row.cents}
              />
            ))}
            {parts.length > 0 ? (
              <div className="my-2 flex flex-col gap-1 border-y border-border py-2">
                {parts.map((row) => (
                  <SummaryRow
                    key={row.key}
                    label={t(SUMMARY_LABEL[row.key])}
                    cents={row.cents}
                  />
                ))}
              </div>
            ) : null}
            <SummaryRow
              label={t(SUMMARY_LABEL.gross)}
              cents={order.grossCents}
              strong
            />
          </dl>

          <Button asChild variant="primary" className="mt-4 w-full">
            <Link href={CATALOGUE_HREF}>
              {t("checkout.confirmation.continue")}
            </Link>
          </Button>
        </aside>
      </div>
    </>
  );
}

function SummaryRow({
  label,
  cents,
  strong = false,
}: {
  label: string;
  cents: number;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-4",
        strong && "text-base font-semibold",
      )}
    >
      <dt className={strong ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd>
        <MoneyText cents={BigInt(cents)} tabular />
      </dd>
    </div>
  );
}
