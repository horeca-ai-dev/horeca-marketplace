/**
 * /dobavljac/porudzbine (D10-A1): the supplier's sub-orders — a compact table with the status and mode filters and paging
 * in the URL (sub-order-list-query.ts, table-url.ts), and the open row's detail in the side panel (`?open=<id>`).
 * The panel holds the status buttons and the history (D12-A1); after a change the page is read again.
 *
 * Reads in one transaction through Member B's queries only (rule 4, D10-B1): `listSubOrders` and, with a panel open,
 * `getSubOrder`. Both limit a supplier to its own sub-orders (and RLS does again); this page adds no checks of its
 * own. A malformed or another supplier's `?open=` id is NotFound → the area's 404 page (rule 6). A buyer or an admin
 * never gets here: requireArea answers 404. Postgres only, never Meilisearch (rule 12).
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SidePanel } from "@/components/domain/data-table/side-panel";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { formatDate } from "@/lib/format";
import { readSubOrderListQuery } from "@/lib/orders/sub-order-list-query";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getSubOrder, listSubOrders } from "@/server/domain/orders";
import { loadPage } from "@/server/http/load-page";
import { SubOrderPanel } from "./sub-order-panel";
import { SubOrdersTable, type SubOrderRow } from "./sub-orders-table";
import { SubOrdersToolbar } from "./sub-orders-toolbar";

const PATH = "/dobavljac/porudzbine";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}

export default async function SupplierOrdersPage({
  searchParams,
}: PageProps<"/dobavljac/porudzbine">) {
  const { actor } = await requireArea("/dobavljac");
  const params = await searchParams;
  const { input, filtered, openId } = readSubOrderListQuery(params);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      page: await listSubOrders(tx, actor, input),
      open: openId
        ? await getSubOrder(tx, actor, { subOrderId: openId })
        : null,
    })),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { page, open } = result.data;
  // A page past the end (an old link) is not "no sub-orders": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref(PATH, toQuery(params), 1));
  }

  const rows: SubOrderRow[] = page.items.map((item) => ({
    ...item,
    placed: formatDate(new Date(item.createdAt)),
  }));
  // With no sub-orders at all there is nothing to filter: the empty state says what comes here.
  const none = page.total === 0 && !filtered;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.supplier.orders")}
        description={t("supplierOrders.description")}
      />
      {none ? null : <SubOrdersToolbar filtered={filtered} />}
      <SubOrdersTable
        rows={rows}
        filtered={filtered}
        pagination={{
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        }}
      />
      {open ? (
        <SidePanel title={open.number} rowId={open.id}>
          <SubOrderPanel subOrder={open} />
        </SidePanel>
      ) : null}
    </>
  );
}
