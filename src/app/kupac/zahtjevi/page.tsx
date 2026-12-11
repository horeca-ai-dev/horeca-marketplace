/**
 * /kupac/zahtjevi (stretch S5, S5-A1; ADR 019; matrix: rfq.view, rfq.create — every buyer member): the buyer's own
 * requests for quote, newest first — a framed table with 56 px rows, the status filter and paging in the URL
 * (src/lib/rfq/list-query.ts, table-url.ts). A row opens the RFQ's own page (the quote comparison); „Novi zahtjev"
 * opens the form.
 *
 * Reads through the domain only (rule 4): `listRfqs` limits a buyer to its own organization's RFQs (and RLS does
 * again); this page adds no checks of its own. A supplier or an admin never gets here: requireArea answers 404.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { RfqsToolbar } from "@/components/domain/rfq/rfqs-toolbar";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { readRfqListQuery } from "@/lib/rfq/list-query";
import { NEW_RFQ_HREF, RFQ_PATH } from "@/lib/rfq/paths";
import { toRfqRow } from "@/lib/rfq/rfq-row";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listRfqs } from "@/server/domain/rfq";
import { loadPage } from "@/server/http/load-page";
import { BuyerRfqsTable } from "./rfqs-table";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}

export default async function BuyerRfqsPage({
  searchParams,
}: PageProps<"/kupac/zahtjevi">) {
  const { actor } = await requireArea("/kupac");
  const params = await searchParams;
  const { input, filtered } = readRfqListQuery(params);

  const result = await loadPage(() =>
    withTx(actor, (tx) => listRfqs(tx, actor, input)),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const page = result.data;
  // A page past the end (an old link) is not "no requests": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref(RFQ_PATH.buyer, toQuery(params), 1));
  }

  // With no requests at all there is nothing to filter: the empty state says what comes here.
  const none = page.total === 0 && !filtered;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("rfq.title")}
        description={t("rfq.list.buyerDescription")}
        // The view's one green button — also with no requests yet, so the header never changes its shape.
        action={
          <Button asChild variant="primary">
            <Link href={NEW_RFQ_HREF}>{t("rfq.list.new")}</Link>
          </Button>
        }
      />
      {none ? null : <RfqsToolbar filtered={filtered} />}
      <BuyerRfqsTable
        rows={page.items.map(toRfqRow)}
        filtered={filtered}
        pagination={{
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        }}
      />
    </>
  );
}
