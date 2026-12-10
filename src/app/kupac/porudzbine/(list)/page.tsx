/**
 * /kupac/porudzbine (D10-A1): the buyer's "My orders" — a framed table with 56 px rows, the status filter and paging in
 * the URL (order-list-query.ts, table-url.ts), and the open row's detail in the side panel (`?open=<id>`), as
 * DESIGN.md asks ("My orders (table → side panel)"). Read-only. Replaces the [...slug] placeholder for this path.
 * The `(list)` route group keeps this list's loading.tsx (a table skeleton) off `[orderId]/potvrda`, which
 * has its own.
 *
 * Reads in one transaction through Member B's queries only (rule 4, D10-B1): `listOrders` and, with a panel open,
 * `getOrder` + `getOrderPayments` (D16-A1: why the last card payment failed). All limit a buyer to its own
 * organization's orders (and RLS does again); this page adds no checks of its own. A malformed or another buyer's `?open=` id is NotFound → the area's 404 page (rule 6). A supplier or an
 * admin never gets here: requireArea answers 404. Postgres only, never Meilisearch (rule 12).
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SidePanel } from "@/components/domain/data-table/side-panel";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { formatDate } from "@/lib/format";
import { readOrderListQuery } from "@/lib/orders/order-list-query";
import { failedPaymentReasonOf } from "@/lib/orders/payment-return";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrder, listOrders } from "@/server/domain/orders";
import { getOrderPayments } from "@/server/domain/payments";
import { loadPage } from "@/server/http/load-page";
import { OrderPanel } from "./order-panel";
import { OrdersTable, type OrderRow } from "./orders-table";
import { OrdersToolbar } from "./orders-toolbar";

const PATH = "/kupac/porudzbine";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}

export default async function BuyerOrdersPage({
  searchParams,
}: PageProps<"/kupac/porudzbine">) {
  const { actor } = await requireArea("/kupac");
  const params = await searchParams;
  const { input, filtered, openId } = readOrderListQuery(params);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      page: await listOrders(tx, actor, input),
      open: openId
        ? {
            order: await getOrder(tx, actor, { orderId: openId }),
            payments: await getOrderPayments(tx, actor, { orderId: openId }),
          }
        : null,
    })),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const { page, open } = result.data;
  // A page past the end (an old link) is not "no orders": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref(PATH, toQuery(params), 1));
  }

  const rows: OrderRow[] = page.items.map((item) => ({
    ...item,
    placed: formatDate(new Date(item.placedAt)),
    suppliers: item.subOrders.map((s) => s.supplierName).join(", "),
  }));
  // With no orders at all there is nothing to filter: the empty state says what comes here.
  const none = page.total === 0 && !filtered;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.buyer.orders")}
        description={t("buyerOrders.description")}
      />
      {none ? null : <OrdersToolbar filtered={filtered} />}
      <OrdersTable
        rows={rows}
        filtered={filtered}
        pagination={{
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        }}
      />
      {open ? (
        <SidePanel title={open.order.number} rowId={open.order.id}>
          <OrderPanel
            order={open.order}
            failedReason={failedPaymentReasonOf(
              open.order,
              open.payments.attempts,
            )}
          />
        </SidePanel>
      ) : null}
    </>
  );
}
