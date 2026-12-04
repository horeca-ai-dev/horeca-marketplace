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
 *   5. cancel only: the reversal ledger entries (below), and an audit entry when the platform cancelled;
 *   6. the `sub_order_events` row (RLS checks that it matches the new status and the actor; a cancel carries the
 *      reason as its note) and, in the same transaction, its status e-mail (`email.send` `sub-order-status-changed`,
 *      id = the event; who gets it is the processor's rule, D12-B1 part 4);
 *   7. `app.recompute_order()` — the order becomes `completed` when its last sub-order is delivered, `cancelled` when
 *      all are cancelled; the card part's payment status follows (all of it cancelled → `not_applicable`);
 *   8. cancel only: an order that now holds more card money than it owes (`refund_due`) gets a `payment.refund` job
 *      in this same transaction (D12-B1 part 3).
 *
 * Cancelling (D12-B1 part 2, decided 04.12.2026):
 *   - the reversals mirror the checkout entries for the mode (012 §4): platform → `sale_reversal` −gross and
 *     `commission_reversal` +commission; direct → `commission_reversal` only. The sub-order's entries then sum to 0,
 *     and an unpaid card sub-order no longer counts as awaiting card payment (#200). RLS (`ledger_insert_reversal`)
 *     accepts exactly these amounts and only once the row is `cancelled`, so the status update runs first. No
 *     RETURNING: the buyer cannot read the ledger;
 *   - the BUYER cannot cancel a platform sub-order while a card payment of the order is open (`created` or `pending`:
 *     the buyer may be on the gateway's page) → 409 `PAYMENT_PENDING`. Only the buyer (012 §4): the supplier cannot
 *     read payments, and an abandoned attempt would block it until expiry (D15-B0). A direct sub-order never waits
 *     for the card part;
 *   - a platform sub-order whose order has received the card money (`paid`, `refund_due`) can be cancelled like any
 *     other — before shipping, the machine allows nothing later (012 §6: refunds only by cancelling a paid platform
 *     sub-order before shipping). Its gross is no longer due, so the order becomes `refund_due` and the worker pays the
 *     difference back (`payment-refund.ts`); the refund is recorded from the gateway's event (D12-B1 part 3).
 *
 * RLS is the second line: the supplier updates only its own sub-orders and ships a platform one only when paid; the
 * buyer updates only a pending one.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { nextSubOrderStatus } from "@/lib/orders/sub-order-machine";
import {
  transitionSubOrderSchema,
  type SubOrderTransition,
  type TransitionSubOrderInput,
  type TransitionSubOrderResult,
} from "@/lib/schemas/order";
import {
  ledgerEntries,
  payments,
  subOrderEvents,
  subOrders,
} from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { PAYMENT_REFUND_RETRY } from "@/server/jobs/queues";
import type { Actor } from "./actor";
import { recordAudit } from "./audit";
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
  PAYMENT_PENDING:
    "A card payment for this order is in progress; this part can be cancelled once it has finished.",
} as const;

/** The ledger texts of a cancellation, next to checkout's "Prodaja" / "Provizija" (create-order.ts). */
const REVERSAL_TEXT = {
  sale_reversal: "Storno prodaje",
  commission_reversal: "Storno provizije",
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
      number: subOrders.number,
      buyerOrgId: subOrders.buyerOrgId,
      supplierOrgId: subOrders.supplierOrgId,
      status: subOrders.status,
      mode: subOrders.mode,
      orderPaymentStatus: subOrders.orderPaymentStatus,
      grossCents: subOrders.grossCents,
      commissionCents: subOrders.commissionCents,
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
  const reason = input.event === "cancel" ? input.reason : null;
  if (
    reason !== null &&
    sub.mode === "platform" &&
    actor.orgType === "buyer" &&
    (await hasOpenPayment(tx, sub.orderId))
  ) {
    throw new Conflict(REFUSED.PAYMENT_PENDING, {
      reason: "PAYMENT_PENDING",
    });
  }

  const updated = await tx
    .update(subOrders)
    .set({
      status: step.to,
      statusChangedAt: sql`now()`,
      ...(reason !== null && {
        cancelReason: reason,
        cancelledByUserId: actor.userId,
      }),
    })
    .where(and(eq(subOrders.id, sub.id), eq(subOrders.status, sub.status)))
    .returning({ id: subOrders.id });
  if (updated.length === 0) {
    throw new Conflict(REFUSED.SUB_ORDER_STATUS_INVALID, {
      reason: "SUB_ORDER_STATUS_INVALID",
    });
  }

  if (reason !== null) {
    await bookReversals(tx, actor, sub);
    if (actor.orgType === "platform") {
      await recordAudit(tx, actor, {
        action: "subOrder.cancel",
        entityType: "sub_order",
        entityId: sub.id,
        before: { status: sub.status },
        after: { status: step.to, reason },
      });
    }
  }

  // RETURNING is allowed: every side reads the events of its own sub-orders (RLS `sub_order_events_read`).
  const [event] = await tx
    .insert(subOrderEvents)
    .values({
      subOrderId: sub.id,
      buyerOrgId: sub.buyerOrgId,
      supplierOrgId: sub.supplierOrgId,
      fromStatus: sub.status,
      toStatus: step.to,
      actorUserId: actor.userId,
      actorOrgId: actor.orgId,
      note: reason,
    })
    .returning({ id: subOrderEvents.id });
  await enqueue(tx, "email.send", {
    template: "sub-order-status-changed",
    id: String(event!.id),
  });
  await tx.execute(sql`select app.recompute_order(${sub.orderId})`);

  if (reason !== null && sub.mode === "platform") {
    // The order's payment status as recompute_order left it (copied onto every sub-order, which every side reads).
    const [after] = await tx
      .select({ orderPaymentStatus: subOrders.orderPaymentStatus })
      .from(subOrders)
      .where(eq(subOrders.id, sub.id));
    if (after?.orderPaymentStatus === "refund_due") {
      await enqueue(
        tx,
        "payment.refund",
        { orderId: sub.orderId },
        PAYMENT_REFUND_RETRY,
      );
    }
  }

  return { subOrderId: sub.id, status: step.to };
}

/** A card payment of the order that may still succeed: started (`created`) or at the gateway (`pending`). */
async function hasOpenPayment(tx: Tx, orderId: string): Promise<boolean> {
  const [open] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.orderId, orderId),
        inArray(payments.status, ["created", "pending"]),
      ),
    )
    .limit(1);
  return open !== undefined;
}

/** The reversals of a cancelled sub-order, mirroring its checkout entries: platform both, direct commission only. */
async function bookReversals(
  tx: Tx,
  actor: Actor,
  sub: {
    id: string;
    number: string;
    supplierOrgId: string;
    mode: "direct" | "platform";
    grossCents: number;
    commissionCents: number;
  },
): Promise<void> {
  const entry = (
    type: keyof typeof REVERSAL_TEXT,
    amountCents: number,
  ): typeof ledgerEntries.$inferInsert => ({
    supplierOrgId: sub.supplierOrgId,
    subOrderId: sub.id,
    type,
    amountCents,
    description: `${REVERSAL_TEXT[type]} ${sub.number}`,
    createdByUserId: actor.userId,
  });
  const reversals = [entry("commission_reversal", sub.commissionCents)];
  if (sub.mode === "platform") {
    reversals.unshift(entry("sale_reversal", -sub.grossCents));
  }
  // No RETURNING: the buyer has no read on ledger_entries (RLS).
  await tx.insert(ledgerEntries).values(reversals);
}
