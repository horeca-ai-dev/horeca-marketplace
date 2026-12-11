/**
 * The `supplier.submit` processor (D9-B1d, decision 012 §7): sends one sub-order to its supplier's order API and
 * writes the answer into `sub_orders.supplier_submission` — the only column the worker may change there (column grant).
 *
 * Enqueued by the checkout for every DIRECT sub-order, in the same transaction (D9-B1c). Platform sub-orders are
 * submitted only after payment (D11-B2 enqueues them then). The payload is untrusted (rule 11), so the sub-order is
 * re-read and sent only when ALL of these hold:
 *   - it exists and is not cancelled;
 *   - it was not answered yet (`supplier_submission = 'pending'`) — a repeated job sends nothing;
 *   - it is direct, or its card part is covered (`cardPartCovered`: an unpaid platform sub-order holds no stock).
 *
 * Answers:  accepted → `accepted` · rejected → `rejected` AND, in the same transaction, the sub-order is cancelled
 * (D12-B1 part 4b, decision 012 §7: any rejected line cancels it) — `app.system_cancel_sub_order(id,
 * 'supplier_rejected')`, rule 10's one system way: reversals per mode, the event, `recompute_order`; then the status
 * e-mail of that event (to both sides, part 4a) and, when the order now holds card money it no longer owes, the
 * refund job (part 3) · no answer → the job throws and pg-boss retries it; on the LAST attempt the sub-order is
 * marked `failed` (nothing is cancelled automatically: the admin sees it, decision 012 §7).
 *
 * An RFQ order (S5-B2, ADR 019) is not sent: its line is no catalogue product, the supplier's stock API does not
 * know it, and the supplier already committed to it with its quote. Once ready (the same checks above), it is marked
 * `accepted` without an API call.
 *
 * The API call runs outside any transaction (rule 11); the update afterwards only changes a row that is still
 * `pending`, so two jobs for one sub-order cannot overwrite each other's answer.
 */
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { SYSTEM_CANCEL_REASONS } from "@/lib/schemas/order";
import {
  orderLines,
  orders,
  organization,
  subOrderEvents,
  subOrders,
} from "@/server/db/schema";
import { withSystemTx, type Tx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import { submitSupplierOrder } from "@/server/suppliers/orders-api";
import { SupplierApiError } from "@/server/suppliers/stock-api";
import { enqueue } from "./enqueue";
import { PAYMENT_REFUND_RETRY, type Payload } from "./queues";

const log = getLogger("supplier-submit");

/**
 * A live platform sub-order may go to its supplier once the order's card money covers it: `paid`, or `refund_due` —
 * more was paid than is due (a card part cancelled while the buyer paid), so every live part is covered while the
 * excess goes back (D12-B1 part 3). The supplier's new-sub-order e-mail uses the same rule.
 */
export const cardPartCovered = (orderPaymentStatus: string) =>
  orderPaymentStatus === "paid" || orderPaymentStatus === "refund_due";

/** A job has more time than a web request (rule 11's 2–3 s is for requests). */
export const SUBMIT_TIMEOUT_MS = 5_000;

type SubmissionResult = "accepted" | "rejected" | "failed";

/** The stored reason of a supplier's rejection: a code, translated by the screens and the e-mail. */
const SUPPLIER_REJECTED: (typeof SYSTEM_CANCEL_REASONS)[number] =
  "supplier_rejected";

/**
 * The supplier said no: `rejected`, and the sub-order cancelled with everything that follows — one transaction, so a
 * rejection is never recorded without its cancellation. Answers whether this job cancelled it (a repeated job finds
 * the submission already answered and does nothing).
 */
async function rejectAndCancel(subOrderId: string): Promise<boolean> {
  return withSystemTx(async (tx) => {
    // The UPDATE locks the row, so the status it returns is the current one.
    const [sub] = await tx
      .update(subOrders)
      .set({ supplierSubmission: "rejected" })
      .where(
        and(
          eq(subOrders.id, subOrderId),
          eq(subOrders.supplierSubmission, "pending"),
        ),
      )
      .returning({ status: subOrders.status, orderId: subOrders.orderId });
    if (!sub) return false;
    if (sub.status !== "pending" && sub.status !== "confirmed") {
      // Shipped or delivered meanwhile (or already cancelled): nothing left to cancel; the admin sees the rejection.
      log.error(
        { subOrderId, status: sub.status },
        "the supplier rejected a sub-order that can no longer be cancelled",
      );
      return false;
    }
    await tx.execute(
      sql`select app.system_cancel_sub_order(${subOrderId}::uuid, ${SUPPLIER_REJECTED})`,
    );
    await afterSystemCancel(tx, subOrderId);
    return true;
  });
}

/**
 * The status e-mail of the system's cancellation and, if card money is now owed back, the refund job. Also used by the
 * payment expiry (D15-B0) after its own `system_cancel_sub_order`.
 */
export async function afterSystemCancel(
  tx: Tx,
  subOrderId: string,
): Promise<void> {
  const [event] = await tx
    .select({ id: subOrderEvents.id })
    .from(subOrderEvents)
    .where(
      and(
        eq(subOrderEvents.subOrderId, subOrderId),
        eq(subOrderEvents.toStatus, "cancelled"),
        isNull(subOrderEvents.actorUserId),
      ),
    )
    .orderBy(desc(subOrderEvents.id))
    .limit(1);
  if (event) {
    await enqueue(tx, "email.send", {
      template: "sub-order-status-changed",
      id: String(event.id),
    });
  }
  const [after] = await tx
    .select({
      orderId: subOrders.orderId,
      orderPaymentStatus: subOrders.orderPaymentStatus,
    })
    .from(subOrders)
    .where(eq(subOrders.id, subOrderId));
  if (after?.orderPaymentStatus === "refund_due") {
    await enqueue(
      tx,
      "payment.refund",
      { orderId: after.orderId },
      PAYMENT_REFUND_RETRY,
    );
  }
}

async function markSubmission(
  subOrderId: string,
  result: SubmissionResult,
): Promise<void> {
  await withSystemTx((tx) =>
    tx
      .update(subOrders)
      .set({ supplierSubmission: result })
      .where(
        and(
          eq(subOrders.id, subOrderId),
          eq(subOrders.supplierSubmission, "pending"),
        ),
      ),
  );
}

export async function processSupplierSubmit(
  data: Payload<"supplier.submit">,
  { isLastAttempt = false }: { isLastAttempt?: boolean } = {},
): Promise<void> {
  const found = await withSystemTx(async (tx) => {
    const [sub] = await tx
      .select({
        id: subOrders.id,
        status: subOrders.status,
        mode: subOrders.mode,
        submission: subOrders.supplierSubmission,
        paid: subOrders.orderPaymentStatus,
        code: organization.slug,
        source: orders.source,
      })
      .from(subOrders)
      .innerJoin(organization, eq(organization.id, subOrders.supplierOrgId))
      .innerJoin(orders, eq(orders.id, subOrders.orderId))
      .where(eq(subOrders.id, data.subOrderId));
    if (!sub) return null;
    const lines = await tx
      .select({ sku: orderLines.sku, qty: orderLines.quantity })
      .from(orderLines)
      .where(eq(orderLines.subOrderId, sub.id))
      .orderBy(asc(orderLines.position));
    return { sub, lines };
  });

  const subOrderId = data.subOrderId;
  if (!found) {
    log.info({ subOrderId }, "no such sub-order; nothing submitted");
    return;
  }
  const { sub, lines } = found;
  if (
    sub.status === "cancelled" ||
    sub.submission !== "pending" ||
    (sub.mode === "platform" && !cardPartCovered(sub.paid))
  ) {
    log.info(
      {
        subOrderId,
        status: sub.status,
        mode: sub.mode,
        submission: sub.submission,
        paid: sub.paid,
      },
      "sub-order not ready for submission (or already answered); nothing submitted",
    );
    return;
  }
  if (sub.source === "rfq") {
    await markSubmission(subOrderId, "accepted");
    log.info(
      { subOrderId },
      "RFQ sub-order accepted without the supplier API (its quote is the supplier's commitment)",
    );
    return;
  }

  try {
    // Outside the transaction: an external call (rule 11).
    const answer = await submitSupplierOrder(
      sub.code,
      { subOrderId, lines },
      { timeoutMs: SUBMIT_TIMEOUT_MS },
    );
    if (answer.status === "rejected") {
      const cancelled = await rejectAndCancel(subOrderId);
      log.warn(
        {
          subOrderId,
          cancelled,
          rejected: answer.lines
            .filter((l) => l.status === "rejected")
            .map((l) => l.sku),
        },
        "the supplier rejected the sub-order",
      );
    } else {
      await markSubmission(subOrderId, answer.status);
      log.info({ subOrderId }, "sub-order accepted by the supplier");
    }
  } catch (error) {
    if (!(error instanceof SupplierApiError)) throw error;
    if (isLastAttempt) {
      await markSubmission(subOrderId, "failed");
      log.error(
        { subOrderId, reason: error.message },
        "no answer from the supplier on the last attempt; marked failed",
      );
    } else {
      log.warn(
        { subOrderId, reason: error.message },
        "no answer from the supplier; will retry",
      );
    }
    throw error;
  }
}
