/**
 * The supplier's own, sent quote on the RFQ's page (S5-A1; ADR 019 §3): what was offered and what became of it.
 * Read-only — a quote is never edited or withdrawn. The amounts for the whole quantity come from the read
 * (`RfqQuoteView`, computed by money.ts); nothing is calculated here.
 *
 * The state is a badge with its label („Poslata", „Prihvaćena", „Odbijena", „Istekla"). An accepted quote became
 * an order: the sentence says so and links the supplier's sub-orders (the read does not carry the sub-order's id).
 * No "use client".
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { Fact } from "@/components/domain/rfq/rfq-facts";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { TEXT_LINK } from "@/components/domain/text-link";
import { formatNumber } from "@/lib/format";
import { formatIsoDate } from "@/lib/pricing/display";
import { formatRfqDay } from "@/lib/rfq/rfq-row";
import type { RfqQuoteView } from "@/lib/schemas/rfq";

const ORDERS_HREF = "/dobavljac/porudzbine";

export function OwnQuote({ quote }: { quote: RfqQuoteView }) {
  const t = useTranslations();
  return (
    <div data-slot="own-quote" className="flex flex-col gap-4">
      <dl className="flex flex-col gap-2 text-sm">
        <Fact label={t("rfq.quote.facts.state")}>
          <StatusBadge entity="rfqQuote" status={quote.state} />
        </Fact>
        <Fact label={t("rfq.quote.facts.price")}>
          <MoneyText cents={BigInt(quote.unitPriceCents)} />
        </Fact>
        <Fact label={t("rfq.quote.facts.vatRate")}>
          {t("rfq.quotes.vatRate", {
            rate: formatNumber(quote.vatRateBps / 100),
          })}
        </Fact>
        <Fact label={t("rfq.quote.facts.net")}>
          <MoneyText cents={BigInt(quote.netCents)} />
        </Fact>
        <Fact label={t("rfq.quote.facts.vat")}>
          <MoneyText cents={BigInt(quote.vatCents)} />
        </Fact>
        <Fact label={t("rfq.quote.facts.gross")}>
          <MoneyText cents={BigInt(quote.grossCents)} className="font-medium" />
        </Fact>
        <Fact label={t("rfq.quote.facts.leadTime")}>
          {t("rfq.quotes.leadTimeDays", { days: quote.leadTimeDays })}
        </Fact>
        <Fact label={t("rfq.quote.facts.validUntil")}>
          {formatIsoDate(quote.validUntil)}
        </Fact>
        <Fact label={t("rfq.quote.facts.sent")}>
          {formatRfqDay(quote.submittedAt)}
        </Fact>
      </dl>
      <div className="flex flex-col gap-1 text-sm">
        <h3 className="text-base font-medium">{t("rfq.quote.noteTitle")}</h3>
        {quote.note ? (
          <p className="max-w-[70ch] break-words whitespace-pre-line">
            {quote.note}
          </p>
        ) : (
          <p className="text-muted-foreground">{t("rfq.quote.noNote")}</p>
        )}
      </div>
      {quote.state === "accepted" ? (
        <p className="max-w-[70ch] text-sm">
          {t("rfq.quote.accepted")}{" "}
          <Link href={ORDERS_HREF} className={TEXT_LINK}>
            {t("rfq.quote.ordersLink")}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
