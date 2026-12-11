/**
 * /kupac/zahtjevi/<id> (stretch S5, S5-A2; ADR 019; matrix: rfq.view, rfq.close, rfqQuote.accept — every buyer
 * member): one of the buyer's own requests for quote — what was asked, every invited supplier with its quote side
 * by side, and the two things the buyer can do: accept one quote (which places an order) or close the request.
 *
 * Its own page, not a side panel: the comparison is a six-column table (DESIGN.md → Row → side panel, exception).
 *
 * Reads through the domain only (rule 4): `getRfq` answers NotFound for another organization's RFQ → the area's
 * 404 page (rule 6). What may be accepted, and in which purchase modes, is the read's own answer
 * (`RfqQuoteView.acceptModes`); this page decides nothing. After an accept the read carries the order, and the
 * page links it.
 *
 * No solid green button in the page flow: the two actions open short dialogs, which hold it (accept) or the
 * destructive one (close).
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { RfqFacts } from "@/components/domain/rfq/rfq-facts";
import { PageHeader } from "@/components/domain/shell/page-header";
import { TEXT_LINK } from "@/components/domain/text-link";
import { RFQ_PATH, buyerOrderHref } from "@/lib/rfq/paths";
import { toComparisonRows } from "@/lib/rfq/rfq-row";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getRfq } from "@/server/domain/rfq";
import { loadPage } from "@/server/http/load-page";
import { CloseRfq } from "./close-rfq";
import { QuotesTable } from "./quotes-table";

export default async function BuyerRfqPage({
  params,
}: PageProps<"/kupac/zahtjevi/[rfqId]">) {
  const { actor } = await requireArea("/kupac");
  const { rfqId } = await params;
  // A malformed id is simply "no such request", not a validation page.
  if (!z.uuid().safeParse(rfqId).success) notFound();

  const result = await loadPage(() =>
    withTx(actor, (tx) => getRfq(tx, actor, { rfqId })),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const rfq = result.data;
  const rows = toComparisonRows(rfq);
  const notes = rows.flatMap((row) =>
    row.quote?.note
      ? [{ id: row.quote.id, supplier: row.supplierName, note: row.quote.note }]
      : [],
  );

  const t = await getTranslations();
  const quantity = t("rfq.quantity", {
    quantity: rfq.quantity,
    unit: t(`catalogue.units.${rfq.unit}`),
  });
  return (
    <>
      <PageHeader
        title={rfq.title}
        description={t("rfq.detail.description", { number: rfq.number })}
        action={
          rfq.status === "open" ? (
            <CloseRfq rfqId={rfq.id} title={rfq.title} />
          ) : undefined
        }
      />
      <div className="flex flex-col gap-8">
        <p className="text-sm">
          <Link href={RFQ_PATH.buyer} className={TEXT_LINK}>
            {t("rfq.back")}
          </Link>
        </p>
        <RfqFacts
          rfq={rfq}
          order={
            rfq.order ? (
              <Link href={buyerOrderHref(rfq.order.id)} className={TEXT_LINK}>
                {rfq.order.number}
              </Link>
            ) : undefined
          }
        />
        <section aria-labelledby="rfq-quotes" className="flex flex-col gap-4">
          <div>
            <h2 id="rfq-quotes" className="text-xl">
              {t("rfq.quotes.title")}
            </h2>
            <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
              {t("rfq.quotes.description")}
            </p>
          </div>
          <QuotesTable rows={rows} quantity={quantity} />
          {notes.length > 0 ? (
            <div className="flex flex-col gap-2 text-sm">
              <h3 className="text-lg">{t("rfq.quotes.notesTitle")}</h3>
              <dl className="flex max-w-[70ch] flex-col gap-2">
                {notes.map((entry) => (
                  <div key={entry.id}>
                    <dt className="font-medium">{entry.supplier}</dt>
                    <dd className="break-words whitespace-pre-line">
                      {entry.note}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
