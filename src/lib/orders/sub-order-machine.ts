/**
 * The sub-order state machine (D12-B1, CLAUDE.md rule 10) — one table decides every status change a PERSON makes:
 *
 *   pending ──confirm──▶ confirmed ──ship──▶ shipped ──deliver──▶ delivered
 *      │                    │
 *      └──────cancel────────┴──▶ cancelled
 *
 *   | from      | event   | who                         | to        | extra condition                          |
 *   |-----------|---------|-----------------------------|-----------|------------------------------------------|
 *   | pending   | confirm | supplier                    | confirmed |                                          |
 *   | confirmed | ship    | supplier                    | shipped   | platform mode: the order is `paid` (M2)  |
 *   | shipped   | deliver | supplier                    | delivered |                                          |
 *   | pending   | cancel  | buyer, supplier, platform   | cancelled |                                          |
 *   | confirmed | cancel  | supplier, platform          | cancelled |                                          |
 *
 * `delivered` and `cancelled` are final. The SYSTEM (worker: payment expiry, supplier-API rejection) does not use
 * this table: it cancels through `app.system_cancel_sub_order`, which allows the same `pending | confirmed` sources.
 *
 * M2 (decision 012 §4): a platform sub-order ships only when its order is `paid` — exactly `paid`, the same test as
 * the second layer in RLS (`sub_orders_update_supplier`), so the domain refuses with 409 before the database would
 * refuse with an error. Confirming before payment is allowed.
 *
 * Pure and framework-free, shared by the domain (`transitionSubOrder` throws a Conflict on a refusal) and the screens
 * (`availableSubOrderTransitions` = which buttons to show). It does not know roles or ownership: that is policy.can.
 */
import type { PurchaseMode } from "@/lib/schemas/checkout";
import type {
  OrderPaymentStatus,
  SubOrderStatus,
  SubOrderTransition,
} from "@/lib/schemas/order";
import { SUB_ORDER_TRANSITIONS } from "@/lib/schemas/order";

/** The side of the actor (= its organization type). */
export type SubOrderSide = "buyer" | "supplier" | "platform";

/** What the machine needs to know about the sub-order. */
export type SubOrderMachineState = {
  status: SubOrderStatus;
  mode: PurchaseMode;
  /** `sub_orders.order_payment_status` — the order's payment status, copied onto the sub-order. */
  orderPaymentStatus: OrderPaymentStatus;
};

/** Why a change is refused — the `Conflict` reason the domain answers with. */
export type SubOrderRefusal = "SUB_ORDER_STATUS_INVALID" | "SUB_ORDER_NOT_PAID";

export type SubOrderStep =
  { ok: true; to: SubOrderStatus } | { ok: false; reason: SubOrderRefusal };

type Edge = { to: SubOrderStatus; sides: readonly SubOrderSide[] };

const TABLE: Record<
  SubOrderStatus,
  Partial<Record<SubOrderTransition, Edge>>
> = {
  pending: {
    confirm: { to: "confirmed", sides: ["supplier"] },
    cancel: { to: "cancelled", sides: ["buyer", "supplier", "platform"] },
  },
  confirmed: {
    ship: { to: "shipped", sides: ["supplier"] },
    cancel: { to: "cancelled", sides: ["supplier", "platform"] },
  },
  shipped: {
    deliver: { to: "delivered", sides: ["supplier"] },
  },
  delivered: {},
  cancelled: {},
};

/** The status after `event` by `side`, or why it is refused. */
export function nextSubOrderStatus(
  state: SubOrderMachineState,
  event: SubOrderTransition,
  side: SubOrderSide,
): SubOrderStep {
  const edge = TABLE[state.status][event];
  if (!edge || !edge.sides.includes(side)) {
    return { ok: false, reason: "SUB_ORDER_STATUS_INVALID" };
  }
  if (
    event === "ship" &&
    state.mode === "platform" &&
    state.orderPaymentStatus !== "paid"
  ) {
    return { ok: false, reason: "SUB_ORDER_NOT_PAID" };
  }
  return { ok: true, to: edge.to };
}

/** The changes `side` may make now, in the order of `SUB_ORDER_TRANSITIONS` — the buttons of the sub-order. */
export function availableSubOrderTransitions(
  state: SubOrderMachineState,
  side: SubOrderSide,
): SubOrderTransition[] {
  return SUB_ORDER_TRANSITIONS.filter(
    (event) => nextSubOrderStatus(state, event, side).ok,
  );
}
