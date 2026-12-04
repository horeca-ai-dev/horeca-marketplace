/**
 * `transitionSubOrder` — THE way a person changes a sub-order's status (D12-B1, CLAUDE.md rule 10; matrix:
 * subOrder.confirm / .ship / .deliver / .cancel). The legal changes are the pure table in
 * `src/lib/orders/sub-order-machine.ts`; the worker's one exception is `app.system_cancel_sub_order`.
 *
 * In one transaction (`withTx(actor)`, rule 2):
 *   1. policy: the action is for this side at all (a buyer confirming → 404, like another area);
 *   2. the sub-order, in the actor's scope (another organization's or a malformed id → 404);
 *   3. the machine: an illegal change → 409 `SUB_ORDER_STATUS_INVALID`; shipping an unpaid platform sub-order →
 *      409 `SUB_ORDER_NOT_PAID` (M2);
 *   4. UPDATE … WHERE status = <the status we read>: if someone else changed it in between, nothing is updated → 409
 *      `SUB_ORDER_STATUS_INVALID`. No `SELECT … FOR UPDATE`: under RLS it would also apply the UPDATE policy and
 *      silently skip a row the actor may read but not update (a buyer and a confirmed sub-order) — a 404 instead of
 *      the 409 the matrix wants;
 *   5. the `sub_order_events` row (RLS checks that it matches the new status and the actor);
 *   6. `app.recompute_order()` — the order becomes `completed` when its last sub-order is delivered.
 *
 * RLS is the second line: the supplier updates only its own sub-orders and ships a platform one only when paid; the
 * buyer updates only a pending one. Cancelling (reversal ledger entries per mode, the refund of a paid card part, the
 * block while a card payment is pending) comes with D12-B1's second part; until then `cancel` is refused.
 */
import { and, eq, sql } from "drizzle-orm";
import { nextSubOrderStatus } from "@/lib/orders/sub-order-machine";
import {
  transitionSubOrderSchema,
  type SubOrderTransition,
  type TransitionSubOrderInput,
  type TransitionSubOrderResult,
} from "@/lib/schemas/order";
import { subOrderEvents, subOrders } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { Conflict, NotFound } from "./errors";
import { ownSubOrders } from "./orders";
import { assertCan, type Action } from "./policy";
import { parseInput } from "./validation";

const ACTION: Record<SubOrderTransition, Action> = {
  confirm: "subOrder.confirm",
  ship: "subOrder.ship",
  deliver: "subOrder.deliver",
  cancel: "subOrder.cancel",
};

const REFUSED = {
  SUB_ORDER_STATUS_INVALID:
    "This sub-order's status does not allow that change (it may have changed meanwhile).",
  SUB_ORDER_NOT_PAID:
    "This sub-order is paid by card and its order is not paid yet, so it cannot be shipped.",
} as const;

export async function transitionSubOrder(
  tx: Tx,
  actor: Actor,
  rawInput: TransitionSubOrderInput,
): Promise<TransitionSubOrderResult> {
  const input = parseInput(transitionSubOrderSchema, rawInput);
  assertCan(actor, ACTION[input.event]);

  const [sub] = await tx
    .select({
      id: subOrders.id,
      orderId: subOrders.orderId,
      buyerOrgId: subOrders.buyerOrgId,
      supplierOrgId: subOrders.supplierOrgId,
      status: subOrders.status,
      mode: subOrders.mode,
      orderPaymentStatus: subOrders.orderPaymentStatus,
    })
    .from(subOrders)
    .where(and(eq(subOrders.id, input.subOrderId), ownSubOrders(actor)));
  if (!sub) throw new NotFound();
  assertCan(actor, ACTION[input.event], {
    orgIds: [sub.buyerOrgId, sub.supplierOrgId],
  });

  const step = nextSubOrderStatus(sub, input.event, actor.orgType);
  if (!step.ok) {
    throw new Conflict(REFUSED[step.reason], { reason: step.reason });
  }
  if (input.event === "cancel") {
    // D12-B1 part 2: reversal entries per mode, the refund of a paid card part, the block while a payment is pending.
    throw new Conflict("Cancelling a sub-order is not available yet.");
  }

  const updated = await tx
    .update(subOrders)
    .set({ status: step.to, statusChangedAt: sql`now()` })
    .where(and(eq(subOrders.id, sub.id), eq(subOrders.status, sub.status)))
    .returning({ id: subOrders.id });
  if (updated.length === 0) {
    throw new Conflict(REFUSED.SUB_ORDER_STATUS_INVALID, {
      reason: "SUB_ORDER_STATUS_INVALID",
    });
  }

  await tx.insert(subOrderEvents).values({
    subOrderId: sub.id,
    buyerOrgId: sub.buyerOrgId,
    supplierOrgId: sub.supplierOrgId,
    fromStatus: sub.status,
    toStatus: step.to,
    actorUserId: actor.userId,
    actorOrgId: actor.orgId,
  });
  await tx.execute(sql`select app.recompute_order(${sub.orderId})`);

  return { subOrderId: sub.id, status: step.to };
}
