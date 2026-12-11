/**
 * What an RFQ says about itself, on both detail pages (S5-A1 / S5-A2): status, quantity, the last day for quotes,
 * where it is delivered, when it was sent — and the buyer's description in full. The buyer's page adds the order
 * placed from the accepted quote; the supplier's page names the buyer.
 *
 * Text only (operations mode). The status is a badge with its label; "the last day has passed" is a sentence next
 * to it, never colour alone. No "use client": works in the pages' Server Components.
 */
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatIsoDate } from "@/lib/pricing/display";
import { formatRfqDay } from "@/lib/rfq/rfq-row";
import type { RfqDetail } from "@/lib/schemas/rfq";

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";

export function Fact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className={FACT_ROW}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function RfqFacts({
  rfq,
  showBuyer = false,
  order,
}: {
  rfq: RfqDetail;
  /** The supplier's page: who asks. */
  showBuyer?: boolean;
  /** The buyer's page: the link to the order placed from the accepted quote. */
  order?: ReactNode;
}) {
  const t = useTranslations();
  const duePassed = rfq.status === "open" && !rfq.acceptingQuotes;
  return (
    <div className="flex flex-col gap-8">
      <dl className="flex flex-col gap-2 text-sm">
        <Fact label={t("rfq.detail.facts.status")}>
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge entity="rfq" status={rfq.status} />
            {duePassed ? <span>{t("rfq.detail.duePassed")}</span> : null}
          </span>
        </Fact>
        {showBuyer ? (
          <Fact label={t("rfq.detail.facts.buyer")}>{rfq.buyerName}</Fact>
        ) : null}
        <Fact label={t("rfq.detail.facts.quantity")}>
          {t("rfq.quantity", {
            quantity: rfq.quantity,
            unit: t(`catalogue.units.${rfq.unit}`),
          })}
        </Fact>
        <Fact label={t("rfq.detail.facts.due")}>
          {formatIsoDate(rfq.quotesDueOn)}
        </Fact>
        <Fact label={t("rfq.detail.facts.city")}>{rfq.deliveryCity}</Fact>
        <Fact label={t("rfq.detail.facts.sent")}>
          {formatRfqDay(rfq.createdAt)}
        </Fact>
        {order ? (
          <Fact label={t("rfq.detail.facts.order")}>{order}</Fact>
        ) : null}
      </dl>
      <section
        aria-labelledby="rfq-description"
        className="flex flex-col gap-2"
      >
        <h2 id="rfq-description" className="text-xl">
          {t("rfq.detail.descriptionTitle")}
        </h2>
        {rfq.description ? (
          <p className="max-w-[70ch] break-words whitespace-pre-line">
            {rfq.description}
          </p>
        ) : (
          <p className="text-muted-foreground">
            {t("rfq.detail.noDescription")}
          </p>
        )}
      </section>
    </div>
  );
}
