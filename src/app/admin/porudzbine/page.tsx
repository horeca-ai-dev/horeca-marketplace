/**
 * /admin/porudzbine (D12-A2): every order on the platform — a framed table with compact rows, the status and payment
 * status filters and paging in the URL (admin-order-list-query.ts, table-url.ts), and the open row's detail in the
 * side panel (`?open=<id>`). Read-only. Replaces the [...slug] placeholder for this path. Same pattern as
 * /kupac/porudzbine and /dobavljac/porudzbine.
 *
 * Reads in one transaction through Member B's queries only (rule 4, D10-B1): `listOrders` and, with a panel open,
 * `getOrder` + `getOrderPayments` (D13-A2) — for the platform they read every order. A malformed or unknown `?open=`
 * id is NotFound → the area's 404 page (rule 6). A buyer or a supplier never gets here: requireArea answers 404. Postgres only, never Meilisearch
 * (rule 12).
 */
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SidePanel } from "@/components/domain/data-table/side-panel";
import { pageHref } from "@/components/domain/data-table/table-url";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { formatDate } from "@/lib/format";
import { readAdminOrderListQuery } from "@/lib/orders/admin-order-list-query";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrder, listOrders } from "@/server/domain/orders";
import { getOrderPayments } from "@/server/domain/payments";
import { loadPage } from "@/server/http/load-page";
import { AdminOrderPanel } from "./order-panel";
import { OrdersTable, type AdminOrderRow } from "./orders-table";
import { OrdersToolbar } from "./orders-toolbar";

const PATH = "/admin/porudzbine";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}

export default async function AdminOrdersPage({
  searchParams,
}: PageProps<"/admin/porudzbine">) {
  const { actor } = await requireArea("/admin");
  const params = await searchParams;
  const { input, filtered, openId } = readAdminOrderListQuery(params);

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
  if (!result.ok) return <ForbiddenPage area="admin" />;
  const { page, open } = result.data;
  // A page past the end (an old link) is not "no orders": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref(PATH, toQuery(params), 1));
  }

  const rows: AdminOrderRow[] = page.items.map((item) => ({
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
        title={t("nav.admin.orders")}
        description={t("adminOrders.description")}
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
          <AdminOrderPanel order={open.order} payments={open.payments} />
        </SidePanel>
      ) : null}
    </>
  );
}
