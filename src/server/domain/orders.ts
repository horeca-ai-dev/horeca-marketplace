/**
 * Order queries (matrix: order.list / order.view for the buyer and the platform; subOrder.list / subOrder.view for
 * the buyer, the supplier and the platform) — D10-B1. The contract (types, input schemas) is
 * `src/lib/schemas/order.ts` (D10-B1a).
 *
 * Reads only, called by Server Components inside `withTx(actor)` (rules 2 and 4). Who reads what:
 *   - a buyer: its own orders (`orders.buyer_org_id`) and their sub-orders, lines and pro-forma;
 *   - a supplier: its own sub-orders (`sub_orders.supplier_org_id`) — never `orders` or the pro-forma (decision 9.5);
 *   - the platform: everything.
 * Every query says the actor's scope itself; RLS (`orders`, `sub_orders`, `order_lines`, `sub_order_events`,
 * `proforma_invoices`) is the second line. Another organization's order or sub-order is NotFound (rule 6) — and so
 * is a malformed id: a page asking for `/kupac/porudzbine/<anything>` gets a 404, not an error page.
 *
 * What is shown is what checkout copied (rule 8): lines from `order_lines`, the buyer and the address from the
 * snapshots; no query joins `products`. The supplier's name is its current legal name (`org_profiles`) — a buyer may
 * read it for every supplier of its sub-orders, also after a suspension (migration 0010).
 *
 * Sub-orders of one order are sorted by the numeric suffix of their number (`-2` before `-10`).
 */
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { compareSubOrderNumbers } from "@/lib/orders/sub-order-number";
import {
  getOrderSchema,
  getSubOrderSchema,
  listOrdersSchema,
  listSubOrdersSchema,
  type GetOrderInput,
  type GetSubOrderInput,
  type ListOrdersInput,
  type ListSubOrdersInput,
  type OrderDetail,
  type OrderLine,
  type OrderPage,
  type OrderPaymentStatus,
  type OrderSubOrder,
  type SubOrderDetail,
  type SubOrderEvent,
  type SubOrderEventBy,
  type SubOrderListItem,
  type SubOrderPage,
  type SubOrderPayment,
} from "@/lib/schemas/order";
import type { BuyerSnapshot, DeliverySnapshot } from "@/lib/schemas/proforma";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import {
  orderLines,
  orders,
  orgProfiles,
  proformaInvoices,
  subOrderEvents,
  subOrders,
} from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import type { Actor } from "./actor";
import { NotFound } from "./errors";
import { sumAmounts } from "./money";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const log = getLogger("orders");

// ───────────────────────── scope ─────────────────────────

/** The orders the actor may read: a buyer its own, the platform all (a supplier never gets here: assertCan). */
function ownOrders(actor: Actor): SQL | undefined {
  if (actor.orgType === "platform") return undefined;
  return eq(orders.buyerOrgId, actor.orgId);
}

/** The sub-orders the actor may read: the buyer's or the supplier's side, the platform all. Also the scope of
 * `transitionSubOrder` (sub-order-transitions.ts). */
export function ownSubOrders(actor: Actor): SQL | undefined {
  if (actor.orgType === "buyer") return eq(subOrders.buyerOrgId, actor.orgId);
  if (actor.orgType === "supplier")
    return eq(subOrders.supplierOrgId, actor.orgId);
  return undefined;
}

// ───────────────────────── mapping ─────────────────────────

/** "Order paid?" for one sub-order: the order's payment status for the card part, nothing for direct. */
function paymentOf(sub: {
  mode: "direct" | "platform";
  orderPaymentStatus: OrderPaymentStatus;
}): SubOrderPayment {
  return sub.mode === "platform" ? sub.orderPaymentStatus : null;
}

const lineColumns = {
  subOrderId: orderLines.subOrderId,
  sku: orderLines.sku,
  name: orderLines.name,
  unit: orderLines.unit,
  quantity: orderLines.quantity,
  unitPriceCents: orderLines.unitPriceCents,
  vatRateBps: orderLines.vatRateBps,
  netCents: orderLines.lineNetCents,
  vatCents: orderLines.lineVatCents,
  grossCents: orderLines.lineGrossCents,
};

/** The lines of these sub-orders, by position, grouped per sub-order. */
async function linesOf(
  tx: Tx,
  subOrderIds: string[],
): Promise<Map<string, OrderLine[]>> {
  const bySubOrder = new Map<string, OrderLine[]>();
  if (subOrderIds.length === 0) return bySubOrder;
  const rows = await tx
    .select(lineColumns)
    .from(orderLines)
    .where(inArray(orderLines.subOrderId, subOrderIds))
    .orderBy(asc(orderLines.position));
  for (const { subOrderId, ...line } of rows) {
    const list = bySubOrder.get(subOrderId) ?? [];
    list.push(line);
    bySubOrder.set(subOrderId, list);
  }
  return bySubOrder;
}

/**
 * The status history of these sub-orders, oldest first, grouped per sub-order; each event names its SIDE (`sideOf`),
 * never a person. One query for all of them.
 */
async function historyOf(
  tx: Tx,
  subs: { id: string; buyerOrgId: string; supplierOrgId: string }[],
): Promise<Map<string, SubOrderEvent[]>> {
  const bySubOrder = new Map<string, SubOrderEvent[]>();
  if (subs.length === 0) return bySubOrder;
  const subById = new Map(subs.map((sub) => [sub.id, sub]));
  const rows = await tx
    .select({
      subOrderId: subOrderEvents.subOrderId,
      fromStatus: subOrderEvents.fromStatus,
      toStatus: subOrderEvents.toStatus,
      createdAt: subOrderEvents.createdAt,
      actorUserId: subOrderEvents.actorUserId,
      actorOrgId: subOrderEvents.actorOrgId,
      note: subOrderEvents.note,
    })
    .from(subOrderEvents)
    .where(inArray(subOrderEvents.subOrderId, [...subById.keys()]))
    .orderBy(asc(subOrderEvents.createdAt), asc(subOrderEvents.id));
  for (const event of rows) {
    const list = bySubOrder.get(event.subOrderId) ?? [];
    list.push({
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      at: event.createdAt.toISOString(),
      by: sideOf(event, subById.get(event.subOrderId)!),
      note: event.note,
    });
    bySubOrder.set(event.subOrderId, list);
  }
  return bySubOrder;
}

const subOrderListColumns = {
  id: subOrders.id,
  number: subOrders.number,
  createdAt: subOrders.createdAt,
  buyerSnapshot: subOrders.buyerSnapshot,
  supplierName: orgProfiles.legalName,
  mode: subOrders.mode,
  status: subOrders.status,
  orderPaymentStatus: subOrders.orderPaymentStatus,
  supplierSubmission: subOrders.supplierSubmission,
  grossCents: subOrders.grossCents,
};

type SubOrderListRow = {
  id: string;
  number: string;
  createdAt: Date;
  buyerSnapshot: unknown;
  supplierName: string;
  mode: "direct" | "platform";
  status: SubOrderListItem["status"];
  orderPaymentStatus: OrderPaymentStatus;
  supplierSubmission: SubOrderListItem["supplierSubmission"];
  grossCents: number;
};

function toSubOrderListItem(row: SubOrderListRow): SubOrderListItem {
  return {
    id: row.id,
    number: row.number,
    createdAt: row.createdAt.toISOString(),
    buyerName: (row.buyerSnapshot as BuyerSnapshot).legal_name,
    supplierName: row.supplierName,
    mode: row.mode,
    status: row.status,
    paymentStatus: paymentOf(row),
    supplierSubmission: row.supplierSubmission,
    grossCents: row.grossCents,
  };
}

// ───────────────────────── buyer: orders ─────────────────────────

/** The buyer's own orders (the platform: all), newest first. */
export async function listOrders(
  tx: Tx,
  actor: Actor,
  rawInput: ListOrdersInput = {},
): Promise<OrderPage> {
  assertCan(actor, "order.list");
  const input = parseInput(listOrdersSchema, rawInput);
  const where = and(
    ownOrders(actor),
    input.status ? eq(orders.status, input.status) : undefined,
    input.paymentStatus
      ? eq(orders.paymentStatus, input.paymentStatus)
      : undefined,
  );
  const [total] = await tx.select({ n: count() }).from(orders).where(where);
  const rows = warnIfEmptyRead(
    log,
    actor,
    "orders.list",
    await tx
      .select({
        id: orders.id,
        number: orders.number,
        placedAt: orders.placedAt,
        status: orders.status,
        paymentStatus: orders.paymentStatus,
        grossCents: orders.grossCents,
        buyerSnapshot: orders.buyerSnapshot,
      })
      .from(orders)
      .where(where)
      .orderBy(desc(orders.placedAt), desc(orders.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
  );
  const subs =
    rows.length === 0
      ? []
      : await tx
          .select({
            orderId: subOrders.orderId,
            number: subOrders.number,
            supplierName: orgProfiles.legalName,
            mode: subOrders.mode,
            status: subOrders.status,
          })
          .from(subOrders)
          .innerJoin(
            orgProfiles,
            eq(orgProfiles.organizationId, subOrders.supplierOrgId),
          )
          .where(
            inArray(
              subOrders.orderId,
              rows.map((r) => r.id),
            ),
          );
  subs.sort((a, b) => compareSubOrderNumbers(a.number, b.number));
  return {
    items: rows.map((row) => ({
      id: row.id,
      number: row.number,
      placedAt: row.placedAt.toISOString(),
      status: row.status,
      paymentStatus: row.paymentStatus,
      grossCents: row.grossCents,
      buyerName: (row.buyerSnapshot as BuyerSnapshot).legal_name,
      subOrders: subs
        .filter((s) => s.orderId === row.id)
        .map(({ number, supplierName, mode, status }) => ({
          number,
          supplierName,
          mode,
          status,
        })),
    })),
    total: total?.n ?? 0,
    page: input.page,
    pageSize: input.pageSize,
  };
}

/** One own order with every sub-order, line and the current pro-forma. Another buyer's (or a malformed id) → NotFound. */
export async function getOrder(
  tx: Tx,
  actor: Actor,
  rawInput: GetOrderInput,
): Promise<OrderDetail> {
  assertCan(actor, "order.view");
  // A malformed id is "no such order" (404), like getProductDetail — not a Validation error page.
  const parsed = getOrderSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  const { orderId } = parsed.data;
  const [order] = await tx
    .select({
      id: orders.id,
      number: orders.number,
      placedAt: orders.placedAt,
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      netCents: orders.netCents,
      vatCents: orders.vatCents,
      grossCents: orders.grossCents,
      buyerSnapshot: orders.buyerSnapshot,
      deliverySnapshot: orders.deliverySnapshot,
    })
    .from(orders)
    .where(and(eq(orders.id, orderId), ownOrders(actor)));
  if (!order) throw new NotFound();

  const subs = await tx
    .select({
      id: subOrders.id,
      number: subOrders.number,
      buyerOrgId: subOrders.buyerOrgId,
      supplierOrgId: subOrders.supplierOrgId,
      supplierName: orgProfiles.legalName,
      mode: subOrders.mode,
      status: subOrders.status,
      orderPaymentStatus: subOrders.orderPaymentStatus,
      cancelReason: subOrders.cancelReason,
      netCents: subOrders.netCents,
      vatCents: subOrders.vatCents,
      grossCents: subOrders.grossCents,
    })
    .from(subOrders)
    .innerJoin(
      orgProfiles,
      eq(orgProfiles.organizationId, subOrders.supplierOrgId),
    )
    .where(eq(subOrders.orderId, orderId));
  subs.sort((a, b) => compareSubOrderNumbers(a.number, b.number));
  const lines = await linesOf(
    tx,
    subs.map((s) => s.id),
  );
  const history = await historyOf(tx, subs);
  // Field by field: the row also carries the buyer's org id (for the history's sides), which the page does not get.
  const subOrderList: OrderSubOrder[] = subs.map((sub) => ({
    id: sub.id,
    number: sub.number,
    supplierOrgId: sub.supplierOrgId,
    supplierName: sub.supplierName,
    mode: sub.mode,
    status: sub.status,
    paymentStatus: paymentOf(sub),
    cancelReason: sub.cancelReason,
    netCents: sub.netCents,
    vatCents: sub.vatCents,
    grossCents: sub.grossCents,
    lines: lines.get(sub.id) ?? [],
    history: history.get(sub.id) ?? [],
  }));

  // The current pro-forma: the newest version still `issued` (a cancellation re-issues it, D12-B1).
  const [proforma] = await tx
    .select({
      id: proformaInvoices.id,
      number: proformaInvoices.number,
      issuedAt: proformaInvoices.issuedAt,
      dueDate: proformaInvoices.dueDate,
      grossCents: proformaInvoices.grossCents,
      paymentReference: proformaInvoices.paymentReference,
      pdfGeneratedAt: proformaInvoices.pdfGeneratedAt,
    })
    .from(proformaInvoices)
    .where(
      and(
        eq(proformaInvoices.orderId, orderId),
        eq(proformaInvoices.status, "issued"),
      ),
    )
    .orderBy(desc(proformaInvoices.version))
    .limit(1);

  return {
    id: order.id,
    number: order.number,
    placedAt: order.placedAt.toISOString(),
    status: order.status,
    paymentStatus: order.paymentStatus,
    netCents: order.netCents,
    vatCents: order.vatCents,
    grossCents: order.grossCents,
    platformGrossCents: sumAmounts(subs.filter((s) => s.mode === "platform"))
      .grossCents,
    directGrossCents: sumAmounts(subs.filter((s) => s.mode === "direct"))
      .grossCents,
    buyer: order.buyerSnapshot as BuyerSnapshot,
    delivery: order.deliverySnapshot as DeliverySnapshot,
    subOrders: subOrderList,
    proforma: proforma
      ? {
          id: proforma.id,
          number: proforma.number,
          issuedAt: proforma.issuedAt.toISOString(),
          dueDate: proforma.dueDate,
          grossCents: proforma.grossCents,
          paymentReference: proforma.paymentReference,
          pdfReady: proforma.pdfGeneratedAt !== null,
        }
      : null,
  };
}

// ───────────────────────── sub-orders (buyer, supplier, platform) ─────────────────────────

/** Own sub-orders — the buyer's or the supplier's side (the platform: all), newest first. */
export async function listSubOrders(
  tx: Tx,
  actor: Actor,
  rawInput: ListSubOrdersInput = {},
): Promise<SubOrderPage> {
  assertCan(actor, "subOrder.list");
  const input = parseInput(listSubOrdersSchema, rawInput);
  const where = and(
    ownSubOrders(actor),
    input.status ? eq(subOrders.status, input.status) : undefined,
    input.mode ? eq(subOrders.mode, input.mode) : undefined,
  );
  const [total] = await tx.select({ n: count() }).from(subOrders).where(where);
  const rows = warnIfEmptyRead(
    log,
    actor,
    "subOrders.list",
    await tx
      .select(subOrderListColumns)
      .from(subOrders)
      .innerJoin(
        orgProfiles,
        eq(orgProfiles.organizationId, subOrders.supplierOrgId),
      )
      .where(where)
      .orderBy(desc(subOrders.createdAt), desc(subOrders.id))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize),
  );
  return {
    items: rows.map(toSubOrderListItem),
    total: total?.n ?? 0,
    page: input.page,
    pageSize: input.pageSize,
  };
}

/** Who made a status change, as a side: no actor user = the worker; otherwise the actor's organization. */
export function sideOf(
  event: { actorUserId: string | null; actorOrgId: string | null },
  sub: { buyerOrgId: string; supplierOrgId: string },
): SubOrderEventBy {
  if (event.actorUserId === null) return "system";
  if (event.actorOrgId === sub.buyerOrgId) return "buyer";
  if (event.actorOrgId === sub.supplierOrgId) return "supplier";
  return "platform";
}

/** One own sub-order with its lines, buyer, address and history — nothing of the order. Anybody else's → NotFound. */
export async function getSubOrder(
  tx: Tx,
  actor: Actor,
  rawInput: GetSubOrderInput,
): Promise<SubOrderDetail> {
  assertCan(actor, "subOrder.view");
  const parsed = getSubOrderSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  const { subOrderId } = parsed.data;
  const [sub] = await tx
    .select({
      ...subOrderListColumns,
      buyerOrgId: subOrders.buyerOrgId,
      supplierOrgId: subOrders.supplierOrgId,
      netCents: subOrders.netCents,
      vatCents: subOrders.vatCents,
      cancelReason: subOrders.cancelReason,
      deliverySnapshot: subOrders.deliverySnapshot,
    })
    .from(subOrders)
    .innerJoin(
      orgProfiles,
      eq(orgProfiles.organizationId, subOrders.supplierOrgId),
    )
    .where(and(eq(subOrders.id, subOrderId), ownSubOrders(actor)));
  if (!sub) throw new NotFound();

  const lines = await linesOf(tx, [sub.id]);
  const history = await historyOf(tx, [sub]);

  return {
    ...toSubOrderListItem(sub),
    netCents: sub.netCents,
    vatCents: sub.vatCents,
    cancelReason: sub.cancelReason,
    buyer: sub.buyerSnapshot as BuyerSnapshot,
    delivery: sub.deliverySnapshot as DeliverySnapshot,
    lines: lines.get(sub.id) ?? [],
    history: history.get(sub.id) ?? [],
  };
}
