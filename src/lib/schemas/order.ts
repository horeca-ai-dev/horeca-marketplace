/**
 * Orders after checkout — the contract between the order screens (D10-A1 "My orders" / order detail, the supplier's
 * sub-orders, D9-A2's confirmation page) and the order queries (D10-B1, `src/server/domain/orders.ts`). Written first
 * (D10-B1a) so the screens can be built while the queries are written.
 *
 * Who reads what (permission-matrix.md: order.list / order.view, subOrder.list / subOrder.view):
 *   - a buyer: its own orders, with every sub-order, line, the delivery address and the pro-forma;
 *   - a supplier: its own sub-orders only — never the order, another supplier's lines or the pro-forma (decision 9.5).
 *     That is why a sub-order carries its own copies of the buyer and the delivery address;
 *   - the platform: everything.
 *
 * Everything shown is what checkout copied (rule 8): names, SKUs, prices and VAT rates come from `order_lines`, the
 * buyer and the address from the snapshots — never from the live product. The supplier's name is the company's
 * current legal name, as at checkout (`PlacedSubOrder`).
 *
 * Amounts in cents (rule 7); dates are ISO 8601 strings (a calendar date is `YYYY-MM-DD`). Shared by UI and server
 * (CLAUDE.md rule 13). Unknown keys are rejected.
 */
import { z } from "zod";
import { PURCHASE_MODES, type PurchaseMode } from "./checkout";
import type { BuyerSnapshot, DeliverySnapshot } from "./proforma";

/** `orders.status` — derived from the sub-orders. */
export const ORDER_STATUSES = [
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * `orders.payment_status` — derived from the PLATFORM part only. `not_applicable`: nothing is due to the platform
 * (a direct-only order, or every platform part cancelled).
 */
export const ORDER_PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "refund_due",
  "not_applicable",
] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export const SUB_ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
] as const;
export type SubOrderStatus = (typeof SUB_ORDER_STATUSES)[number];

/** Sending the sub-order to the supplier's API (decision 012 §7). */
export const SUPPLIER_SUBMISSIONS = [
  "pending",
  "accepted",
  "rejected",
  "failed",
] as const;
export type SupplierSubmission = (typeof SUPPLIER_SUBMISSIONS)[number];

const page = z.number().int().min(1).default(1);
const pageSize = z.number().int().min(1).max(100).default(25);

/** The actor's orders (the platform: all), newest first; optionally by status and by payment status. */
export const listOrdersSchema = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  paymentStatus: z.enum(ORDER_PAYMENT_STATUSES).optional(),
  page,
  pageSize,
});

export const getOrderSchema = z.strictObject({
  orderId: z.uuid(),
});

/** The actor's sub-orders — as the buyer or as the supplier (the platform: all), newest first. */
export const listSubOrdersSchema = z.strictObject({
  status: z.enum(SUB_ORDER_STATUSES).optional(),
  mode: z.enum(PURCHASE_MODES).optional(),
  page,
  pageSize,
});

export const getSubOrderSchema = z.strictObject({
  subOrderId: z.uuid(),
});

export type ListOrdersInput = z.input<typeof listOrdersSchema>;
export type GetOrderInput = z.input<typeof getOrderSchema>;
export type ListSubOrdersInput = z.input<typeof listSubOrdersSchema>;
export type GetSubOrderInput = z.input<typeof getSubOrderSchema>;

// ───────────────────────── status changes (D12-B1) ─────────────────────────

/**
 * What a person can do to a sub-order (matrix: subOrder.confirm / .ship / .deliver / .cancel). Which one is legal
 * from which status, for which side, is `src/lib/orders/sub-order-machine.ts`.
 */
export const SUB_ORDER_TRANSITIONS = [
  "confirm",
  "ship",
  "deliver",
  "cancel",
] as const;
export type SubOrderTransition = (typeof SUB_ORDER_TRANSITIONS)[number];

/**
 * Why the SYSTEM cancelled a sub-order — stored as these codes in `cancel_reason` (and the event's note) by
 * `app.system_cancel_sub_order`, so the screens and e-mails translate them. A person's reason is free text.
 *   payment_expired   — the card part was not paid in time (D15-B0)
 *   supplier_rejected — the supplier's order API refused the sub-order (D12-B1)
 */
export const SYSTEM_CANCEL_REASONS = [
  "payment_expired",
  "supplier_rejected",
] as const;
export type SystemCancelReason = (typeof SYSTEM_CANCEL_REASONS)[number];

/** A cancel reason, as typed by a person. */
const cancelReason = z.string().trim().min(1).max(500);

/** One status change of an own sub-order. A cancellation needs a reason; the other changes take none. */
export const transitionSubOrderSchema = z.discriminatedUnion("event", [
  z.strictObject({
    subOrderId: z.uuid(),
    event: z.enum(["confirm", "ship", "deliver"]),
  }),
  z.strictObject({
    subOrderId: z.uuid(),
    event: z.literal("cancel"),
    reason: cancelReason,
  }),
]);
export type TransitionSubOrderInput = z.input<typeof transitionSubOrderSchema>;

/** The sub-order after the change. */
export type TransitionSubOrderResult = {
  subOrderId: string;
  status: SubOrderStatus;
};

// ───────────────────────── results ─────────────────────────

/** One ordered line as checkout stored it (`order_lines`, by `position`). */
export type OrderLine = {
  sku: string;
  name: string;
  /** As stored; a known unit has a short label in `catalogue.units`. */
  unit: string;
  quantity: number;
  /** Net unit price at checkout. */
  unitPriceCents: number;
  vatRateBps: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
};

/**
 * Whether the platform part was paid, for one sub-order: the order's payment status for a `platform` sub-order,
 * `null` for a `direct` one (the buyer pays the supplier outside the platform — nothing to show).
 */
export type SubOrderPayment = OrderPaymentStatus | null;

/** A row of "My orders" (and of the admin's "All orders"). */
export type OrderListItem = {
  id: string;
  /** `ORD-2026-000123` */
  number: string;
  placedAt: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  grossCents: number;
  /** The buyer at checkout (`buyer_snapshot.legal_name`) — for the platform's list. */
  buyerName: string;
  /** By sub-order number. */
  subOrders: {
    number: string;
    supplierName: string;
    mode: PurchaseMode;
    status: SubOrderStatus;
  }[];
};

/** One sub-order inside the buyer's order detail. */
export type OrderSubOrder = {
  id: string;
  /** `ORD-2026-000123-1` */
  number: string;
  supplierOrgId: string;
  supplierName: string;
  mode: PurchaseMode;
  status: SubOrderStatus;
  paymentStatus: SubOrderPayment;
  /** Set when `status` is `cancelled`. */
  cancelReason: string | null;
  netCents: number;
  vatCents: number;
  grossCents: number;
  lines: OrderLine[];
  /** Status changes of this sub-order, oldest first (the same as `SubOrderDetail.history`). */
  history: SubOrderEvent[];
};

/** The order's current pro-forma (platform part only, decision 012 §5). */
export type OrderProforma = {
  id: string;
  /** `PF-2026-000045` */
  number: string;
  issuedAt: string;
  /** `YYYY-MM-DD` */
  dueDate: string;
  grossCents: number;
  paymentReference: string;
  /** The PDF exists (rendered by the worker); until then there is nothing to download. */
  pdfReady: boolean;
};

/** The buyer's order page (also D9-A2's confirmation page). */
export type OrderDetail = {
  id: string;
  number: string;
  placedAt: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  /** Totals at checkout (= Σ sub-orders); never change afterwards. */
  netCents: number;
  vatCents: number;
  grossCents: number;
  /** Σ gross of the `platform` sub-orders at checkout: the card part (as `PlacedOrder`). */
  platformGrossCents: number;
  /** Σ gross of the `direct` sub-orders at checkout: invoiced by the suppliers. */
  directGrossCents: number;
  buyer: BuyerSnapshot;
  delivery: DeliverySnapshot;
  /** By sub-order number. */
  subOrders: OrderSubOrder[];
  /** `null`: the order has no platform part. */
  proforma: OrderProforma | null;
};

/** A row of the supplier's sub-orders (and the platform's). No commission: the buyer may read sub-orders too. */
export type SubOrderListItem = {
  id: string;
  number: string;
  createdAt: string;
  /** The buyer at checkout (`sub_orders.buyer_snapshot.legal_name`). */
  buyerName: string;
  supplierName: string;
  mode: PurchaseMode;
  status: SubOrderStatus;
  /** "Order paid?" — `null` for direct. */
  paymentStatus: SubOrderPayment;
  supplierSubmission: SupplierSubmission;
  grossCents: number;
};

/** Who changed a sub-order's status — the side only, never a person of another company. `system` = the worker. */
export type SubOrderEventBy = "buyer" | "supplier" | "platform" | "system";

export type SubOrderEvent = {
  /** `null` for the first event (the sub-order was created). */
  fromStatus: SubOrderStatus | null;
  toStatus: SubOrderStatus;
  at: string;
  by: SubOrderEventBy;
  note: string | null;
};

/** The supplier's sub-order side panel: its own lines, the buyer and the address — nothing of the order. */
export type SubOrderDetail = SubOrderListItem & {
  netCents: number;
  vatCents: number;
  cancelReason: string | null;
  buyer: BuyerSnapshot;
  delivery: DeliverySnapshot;
  lines: OrderLine[];
  /** Oldest first. */
  history: SubOrderEvent[];
};

export type OrderPage = {
  items: OrderListItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type SubOrderPage = {
  items: SubOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
};
