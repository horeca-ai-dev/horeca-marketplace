/**
 * Two blocks of a buyer's order, shared by the order confirmation (D9-A2) and the buyer's order side panel (D10-A1):
 *
 *   DeliveryAddress   the delivery location as copied at checkout (rule 8), with the contact if there is one
 *   OrderAmounts      net, VAT, the card / supplier-invoice split as placed (between two rules) and the total —
 *                     one right-aligned tabular column (DESIGN.md → Checkout summary), rows from `summaryRowsOf`
 *
 * Presentational, no arithmetic: every amount is the contract's own; `BigInt()` is a type conversion for MoneyText.
 */
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { summaryRowsOf, type SummaryRowKey } from "@/lib/orders/confirmation";
import type { DeliverySnapshot } from "@/lib/schemas/proforma";
import type { OrderDetail } from "@/lib/schemas/order";
import { cn } from "@/lib/utils";

/** The summary's labels: the checkout's own wording (DESIGN.md → fixed wording, "Checkout split"). */
const SUMMARY_LABEL = {
  net: "checkout.summary.net",
  vat: "checkout.summary.vat",
  card: "checkout.summary.card",
  direct: "checkout.summary.direct",
  gross: "checkout.summary.gross",
} as const satisfies Record<SummaryRowKey, string>;

export function DeliveryAddress({
  delivery,
  className,
}: {
  delivery: DeliverySnapshot;
  className?: string;
}) {
  const t = useTranslations("checkout.confirmation");
  const contact = [delivery.contact_name, delivery.contact_phone]
    .filter(Boolean)
    .join(", ");
  return (
    <address className={cn("not-italic", className)}>
      {delivery.label}
      <br />
      {delivery.address_line}, {delivery.postal_code} {delivery.city}
      {contact ? (
        <>
          <br />
          {t("contact", { contact })}
        </>
      ) : null}
    </address>
  );
}

export function OrderAmounts({
  order,
  className,
}: {
  order: OrderDetail;
  className?: string;
}) {
  const t = useTranslations();
  const rows = summaryRowsOf(order);
  const amounts = rows.filter((r) => r.key === "net" || r.key === "vat");
  // The card / supplier-invoice split sits between two rules, above the total (DESIGN.md → Checkout summary).
  const parts = rows.filter((r) => r.key === "card" || r.key === "direct");
  return (
    <dl className={cn("flex flex-col gap-1 text-sm", className)}>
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
