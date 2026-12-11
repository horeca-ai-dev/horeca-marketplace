/**
 * /dobavljac/zahtjevi (stretch S5, S5-A1; ADR 019; matrix: rfq.view — every supplier member): the supplier's inbox
 * of requests for quote — only the RFQs it was invited to, newest first. A compact table with the status filter
 * and paging in the URL (src/lib/rfq/list-query.ts, table-url.ts); a row opens the RFQ's own page, where the
 * supplier quotes.
 *
 * Reads through the domain only (rule 4): `listRfqs` limits a supplier to the RFQs that name it (and RLS does
 * again); this page adds no checks of its own. A buyer or an admin never gets here: requireArea answers 404.
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { RfqsToolbar } from "@/components/domain/rfq/rfqs-toolbar";
import { PageHeader } from "@/components/domain/shell/page-header";
import { readRfqListQuery } from "@/lib/rfq/list-query";
import { RFQ_PATH } from "@/lib/rfq/paths";
import { toRfqRow } from "@/lib/rfq/rfq-row";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listRfqs } from "@/server/domain/rfq";
import { loadPage } from "@/server/http/load-page";
import { SupplierRfqsTable } from "./rfqs-table";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}

export default async function SupplierRfqsPage({
  searchParams,
}: PageProps<"/dobavljac/zahtjevi">) {
  const { actor } = await requireArea("/dobavljac");
  const params = await searchParams;
  const { input, filtered } = readRfqListQuery(params);

  const result = await loadPage(() =>
    withTx(actor, (tx) => listRfqs(tx, actor, input)),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const page = result.data;
  // A page past the end (an old link) is not "no requests": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref(RFQ_PATH.supplier, toQuery(params), 1));
  }

  // With no requests at all there is nothing to filter: the empty state says what comes here.
  const none = page.total === 0 && !filtered;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("rfq.title")}
        description={t("rfq.list.supplierDescription")}
      />
      {none ? null : <RfqsToolbar filtered={filtered} />}
      <SupplierRfqsTable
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
