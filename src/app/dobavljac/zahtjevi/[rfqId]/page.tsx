/**
 * /dobavljac/zahtjevi/<id> (stretch S5, S5-A1; ADR 019; matrix: rfq.view, rfqQuote.submit — every supplier member):
 * one RFQ this supplier was invited to, and its own quote — the form while it may still quote, the sent quote with
 * its state afterwards. A supplier never sees the other suppliers or their quotes (`getRfq` leaves them out).
 *
 * Its own page, not a side panel: the quote form has five fields (DESIGN.md → no long forms in a panel).
 *
 * Reads in one transaction through the domain (rule 4). `getRfq` answers NotFound for an RFQ this supplier is not
 * invited to → the area's 404 page (rule 6). The VAT rates are the platform's (`settings`), and the date window is
 * the database's clock in Podgorica — the same one `submitRfqQuote` checks „valid until" against.
 *
 * What stands in the quote's place, in this order: the sent quote · „suspended" (a suspended supplier cannot
 * quote) · the form (RFQ open, last day not passed) · why no quote can be sent any more.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { RfqFacts } from "@/components/domain/rfq/rfq-facts";
import { PageHeader } from "@/components/domain/shell/page-header";
import { TEXT_LINK } from "@/components/domain/text-link";
import { formatIsoDate } from "@/lib/pricing/display";
import { RFQ_PATH } from "@/lib/rfq/paths";
import { RFQ_QUOTE_VALID_MAX_DAYS } from "@/lib/schemas/rfq";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrgProfile } from "@/server/domain/org-profile";
import { loadVatRatesBps } from "@/server/domain/products";
import { dateWindow, getRfq } from "@/server/domain/rfq";
import { loadPage } from "@/server/http/load-page";
import { OwnQuote } from "./own-quote";
import { QuoteForm } from "./quote-form";

const NOTE =
  "max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text";

export default async function SupplierRfqPage({
  params,
}: PageProps<"/dobavljac/zahtjevi/[rfqId]">) {
  const { actor } = await requireArea("/dobavljac");
  const { rfqId } = await params;
  // A malformed id is simply "no such request", not a validation page.
  if (!z.uuid().safeParse(rfqId).success) notFound();

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      rfq: await getRfq(tx, actor, { rfqId }),
      profile: await getOrgProfile(tx, actor),
      vatRates: await loadVatRatesBps(tx),
      window: await dateWindow(tx, RFQ_QUOTE_VALID_MAX_DAYS),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { rfq, profile, vatRates, window } = result.data;
  // A supplier's read carries only its own quote: one, or none yet.
  const quote = rfq.quotes[0];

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
      />
      <div className="flex max-w-3xl flex-col gap-8">
        <p className="text-sm">
          <Link href={RFQ_PATH.supplier} className={TEXT_LINK}>
            {t("rfq.back")}
          </Link>
        </p>
        <RfqFacts rfq={rfq} showBuyer />
        <section aria-labelledby="own-quote" className="flex flex-col gap-4">
          <h2 id="own-quote" className="text-xl">
            {t("rfq.quote.title")}
          </h2>
          {quote ? (
            <OwnQuote quote={quote} />
          ) : profile.status === "suspended" ? (
            <p role="status" className={NOTE}>
              {t("rfq.errors.suspended")}
            </p>
          ) : rfq.acceptingQuotes ? (
            <QuoteForm
              rfqId={rfq.id}
              intro={t("rfq.quote.intro", { quantity })}
              unit={t(`catalogue.units.${rfq.unit}`)}
              vatRates={vatRates}
              window={window}
              lastDay={formatIsoDate(window.last)}
            />
          ) : (
            <p role="status" className={NOTE}>
              {rfq.status === "closed"
                ? t("rfq.quote.closed")
                : t("rfq.quote.duePassed")}
            </p>
          )}
        </section>
      </div>
    </>
  );
}
