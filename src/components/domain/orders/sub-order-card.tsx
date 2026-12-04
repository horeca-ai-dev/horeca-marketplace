/**
 * One sub-order of a buyer's order as a card (a repeated item — the one place a card is allowed, DESIGN.md): the
 * supplier, the sub-order's number, mode, status and payment badge (platform only), its lines and amounts, and one
 * sentence on what happens next (per mode, or the cancel reason). Shared by the order confirmation (D9-A2) and the
 * buyer's order side panel (D10-A1); the admin's order panel (D12-A2) shows it without the buyer-facing next step.
 *
 * Presentational, no arithmetic: every amount is the contract's own; `BigInt()` is a type conversion for MoneyText.
 */
import { useTranslations } from "next-intl";
import { AmountRows, CART_CARD } from "@/components/domain/cart/cart-page-view";
import { OrderLines } from "@/components/domain/orders/order-lines";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { nextStepOf, paymentBadgeOf } from "@/lib/orders/confirmation";
import type { OrderSubOrder } from "@/lib/schemas/order";
import { cn } from "@/lib/utils";

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";

function NextStep({
  subOrder,
  cancelOnly,
}: {
  subOrder: OrderSubOrder;
  cancelOnly: boolean;
}) {
  const t = useTranslations("checkout.confirmation.next");
  const step = nextStepOf(subOrder);
  if (cancelOnly && step.kind !== "cancelled") return null;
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

export function SubOrderCard({
  subOrder,
  headingLevel = "h2",
  nextStep = "buyer",
}: {
  subOrder: OrderSubOrder;
  /** `h3` inside the side panel, whose title is the h2. */
  headingLevel?: "h2" | "h3";
  /**
   * `buyer` (default): the closing sentence speaks to the buyer (what happens next, or why it was cancelled).
   * `cancelReason`: only the cancellation sentence, for a reader who is not the buyer (the admin's panel, D12-A2).
   */
  nextStep?: "buyer" | "cancelReason";
}) {
  const t = useTranslations();
  const Heading = headingLevel;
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
      <Heading id={titleId} className="text-lg">
        {subOrder.supplierName}
      </Heading>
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
      <OrderLines
        lines={subOrder.lines}
        label={t("cart.lines", { name: subOrder.supplierName })}
        className="mt-3"
      />
      <AmountRows
        amounts={subOrder}
        labels={{
          net: t("cart.group.net"),
          vat: t("cart.group.vat"),
          gross: t("cart.group.gross"),
        }}
        className="mt-3 ml-auto max-w-xs"
      />
      <NextStep subOrder={subOrder} cancelOnly={nextStep === "cancelReason"} />
    </section>
  );
}
