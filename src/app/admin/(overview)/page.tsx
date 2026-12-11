/**
 * /admin (D13-A2): the platform admin's landing page — a work list, not a dashboard. Three sections, each one line
 * of figures in words, a short framed table (at most OVERVIEW_ROWS rows, fixed height) and links into the screens
 * where the work is done. Read-only: no button, no action.
 *
 *   1. Isplate i provizija   the suppliers the platform can pay out now, or that owe it commission, largest amount
 *                            first → the supplier's ledger page. /admin/provizija keeps the four totals and every
 *                            supplier; this page shows only the two debts and who to act on.
 *   2. Porudžbine            three counts as links into /admin/porudzbine with that filter, and the newest orders
 *                            → the order's panel.
 *   3. Zatraženi ugovori     contract requests a supplier has not answered yet. Information only: the supplier
 *                            answers, and the platform has no contracts screen to link to.
 *
 * Reads in one transaction through the existing queries only (rule 4): `listSupplierBalances` (commission.report),
 * `listOrders` (order.list) and `listAgreements` (agreement.view) — for the platform they read everything. A count
 * is a query's `total`; nothing is counted or added up here (rule 7). A buyer or a supplier never gets here:
 * requireArea answers 404. Postgres only, never Meilisearch (rule 12).
 *
 * Not here: sub-orders whose supplier submission failed (`listSubOrders` cannot filter by it and has no order id),
 * orders 30 d and GMV (no domain read).
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { MoneyText } from "@/components/domain/money-text";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/domain/shell/page-header";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import {
  adminOrdersHref,
  ADMIN_ORDERS_PATH,
  OVERVIEW_ROWS,
  OVERVIEW_SUPPLIER_SCAN,
  suppliersNeedingAction,
} from "@/lib/admin/overview";
import { formatDate, formatMoney } from "@/lib/format";
import {
  ADMIN_COMMISSION_PATH,
  supplierLedgerHref,
} from "@/lib/ledger/admin-ledger";
import { orderPaymentBadgeOf } from "@/lib/orders/confirmation";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listAgreements } from "@/server/domain/agreements";
import { listSupplierBalances } from "@/server/domain/ledger";
import { listOrders } from "@/server/domain/orders";
import { loadPage } from "@/server/http/load-page";
import {
  OVERVIEW_LINK,
  OVERVIEW_NAME,
  OVERVIEW_ROW_LINK,
  OverviewSection,
  OverviewTable,
  type OverviewRow,
} from "./overview-parts";

/** An amount of a column, or a dash when this row has none on that side. */
function Amount({ cents }: { cents: number | null }) {
  return cents === null ? (
    <span aria-hidden="true">—</span>
  ) : (
    <MoneyText cents={BigInt(cents)} tabular />
  );
}

export default async function AdminOverviewPage() {
  const { actor } = await requireArea("/admin");

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      balances: await listSupplierBalances(tx, actor, {
        page: 1,
        pageSize: OVERVIEW_SUPPLIER_SCAN,
      }),
      latest: await listOrders(tx, actor, { pageSize: OVERVIEW_ROWS }),
      // Only the totals of these three are used.
      inProgress: await listOrders(tx, actor, {
        status: "in_progress",
        pageSize: 1,
      }),
      unpaid: await listOrders(tx, actor, {
        paymentStatus: "unpaid",
        pageSize: 1,
      }),
      refundDue: await listOrders(tx, actor, {
        paymentStatus: "refund_due",
        pageSize: 1,
      }),
      requested: await listAgreements(tx, actor, {
        status: "requested",
        pageSize: OVERVIEW_ROWS,
      }),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="admin" />;
  const { balances, latest, inProgress, unpaid, refundDue, requested } =
    result.data;

  // With more suppliers than one read returns, "who needs action" would be incomplete: say so instead.
  const tooManySuppliers = balances.total > balances.items.length;
  const actions = tooManySuppliers
    ? []
    : suppliersNeedingAction(balances.items);

  const t = await getTranslations();

  const supplierRows: OverviewRow[] = actions
    .slice(0, OVERVIEW_ROWS)
    .map((action) => ({
      id: action.supplierId,
      cells: [
        <Link
          key="name"
          href={supplierLedgerHref(action.supplierId)}
          className={cn(OVERVIEW_ROW_LINK, OVERVIEW_NAME)}
        >
          {action.legalName}
        </Link>,
        <Amount key="payable" cents={action.payableCents} />,
        <Amount key="owed" cents={action.owedCents} />,
      ],
    }));

  const orderRows: OverviewRow[] = latest.items.map((order) => {
    const payment = orderPaymentBadgeOf(order);
    return {
      id: order.id,
      cells: [
        <Link
          key="number"
          href={adminOrdersHref({ open: order.id })}
          className={OVERVIEW_ROW_LINK}
        >
          {order.number}
        </Link>,
        <span key="buyer" className={OVERVIEW_NAME}>
          {order.buyerName}
        </span>,
        <StatusBadge key="status" entity="order" status={order.status} />,
        payment ? (
          <StatusBadge key="payment" entity="orderPayment" status={payment} />
        ) : (
          <span key="payment">
            <span aria-hidden="true">—</span>
            <span className="sr-only">{t("adminOrders.noPayment")}</span>
          </span>
        ),
        <MoneyText key="gross" cents={BigInt(order.grossCents)} tabular />,
        formatDate(new Date(order.placedAt)),
      ],
    };
  });

  const contractRows: OverviewRow[] = requested.items.map((contract) => ({
    id: contract.id,
    cells: [
      <span key="buyer" className={OVERVIEW_NAME}>
        {contract.buyerName}
      </span>,
      <span key="supplier" className={OVERVIEW_NAME}>
        {contract.supplierName}
      </span>,
      formatDate(new Date(contract.requestedAt)),
    ],
  }));

  const counts = [
    {
      href: adminOrdersHref({ status: "in_progress" }),
      label: t("adminOverview.orders.inProgress", { count: inProgress.total }),
    },
    {
      href: adminOrdersHref({ paymentStatus: "unpaid" }),
      label: t("adminOverview.orders.unpaid", { count: unpaid.total }),
    },
    {
      href: adminOrdersHref({ paymentStatus: "refund_due" }),
      label: t("adminOverview.orders.refundDue", { count: refundDue.total }),
    },
  ];

  return (
    <>
      <PageHeader
        title={t("nav.admin.overview")}
        description={t("adminOverview.description")}
      />

      <OverviewSection
        id="overview-money"
        title={t("adminOverview.money.heading")}
        lead={t("adminOverview.money.lead", {
          owed: formatMoney(BigInt(balances.kpis.owedToSuppliersCents)),
          owedBy: formatMoney(BigInt(balances.kpis.owedBySuppliersCents)),
        })}
        foot={
          <Link href={ADMIN_COMMISSION_PATH} className={OVERVIEW_LINK}>
            {tooManySuppliers || actions.length > OVERVIEW_ROWS
              ? t("adminOverview.money.all", { count: balances.total })
              : t("nav.admin.commission")}
          </Link>
        }
      >
        <OverviewTable
          caption={t("adminOverview.money.caption")}
          columns={[
            { header: t("adminOverview.money.columns.supplier"), name: true },
            { header: t("adminOverview.money.columns.payable"), align: "end" },
            { header: t("adminOverview.money.columns.owed"), align: "end" },
          ]}
          rows={supplierRows}
          empty={
            tooManySuppliers
              ? t("adminOverview.money.tooMany", {
                  max: OVERVIEW_SUPPLIER_SCAN,
                })
              : t("adminOverview.money.empty")
          }
        />
      </OverviewSection>

      <OverviewSection
        id="overview-orders"
        title={t("adminOverview.orders.heading")}
        lead={
          <ul
            aria-label={t("adminOverview.orders.counts")}
            className="flex flex-wrap gap-x-6 gap-y-1"
          >
            {counts.map(({ href, label }) => (
              <li key={href}>
                <Link href={href} className={OVERVIEW_LINK}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        }
        foot={
          <Link href={ADMIN_ORDERS_PATH} className={OVERVIEW_LINK}>
            {t("adminOverview.orders.all", { count: latest.total })}
          </Link>
        }
      >
        <OverviewTable
          caption={t("adminOverview.orders.caption")}
          columns={[
            { header: t("adminOrders.columns.number") },
            { header: t("adminOrders.columns.buyer"), priority: "medium" },
            { header: t("adminOrders.columns.status") },
            { header: t("adminOrders.columns.payment"), priority: "medium" },
            { header: t("adminOrders.columns.gross"), align: "end" },
            {
              header: t("adminOrders.columns.placed"),
              align: "end",
              priority: "low",
            },
          ]}
          rows={orderRows}
          empty={t("adminOrders.empty.none")}
        />
      </OverviewSection>

      <OverviewSection
        id="overview-contracts"
        title={t("adminOverview.contracts.heading")}
        lead={t("adminOverview.contracts.lead", {
          count: requested.total,
          max: OVERVIEW_ROWS,
        })}
      >
        <OverviewTable
          caption={t("adminOverview.contracts.caption")}
          columns={[
            { header: t("adminOverview.contracts.columns.buyer"), name: true },
            {
              header: t("adminOverview.contracts.columns.supplier"),
              name: true,
            },
            {
              header: t("adminOverview.contracts.columns.requested"),
              align: "end",
            },
          ]}
          rows={contractRows}
          empty={t("adminOverview.contracts.empty")}
        />
      </OverviewSection>
    </>
  );
}
