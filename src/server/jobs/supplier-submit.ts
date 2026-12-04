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
 * Answers:  accepted → `accepted` · rejected → `rejected` (the automatic cancellation of a rejected sub-order, with its
 * e-mails and refund, is D12-B1) · no answer → the job throws and pg-boss retries it; on the LAST attempt the
 * sub-order is marked `failed` (nothing is cancelled automatically: the admin sees it, decision 012 §7).
 *
 * The API call runs outside any transaction (rule 11); the update afterwards only changes a row that is still
 * `pending`, so two jobs for one sub-order cannot overwrite each other's answer.
 */
import { and, asc, eq } from "drizzle-orm";
import { orderLines, organization, subOrders } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import { submitSupplierOrder } from "@/server/suppliers/orders-api";
import { SupplierApiError } from "@/server/suppliers/stock-api";
import type { Payload } from "./queues";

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
      })
      .from(subOrders)
      .innerJoin(organization, eq(organization.id, subOrders.supplierOrgId))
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

  try {
    // Outside the transaction: an external call (rule 11).
    const answer = await submitSupplierOrder(
      sub.code,
      { subOrderId, lines },
      { timeoutMs: SUBMIT_TIMEOUT_MS },
    );
    await markSubmission(subOrderId, answer.status);
    if (answer.status === "rejected") {
      log.warn(
        {
          subOrderId,
          rejected: answer.lines
            .filter((l) => l.status === "rejected")
            .map((l) => l.sku),
        },
        "the supplier rejected the sub-order (its cancellation comes with D12-B1)",
      );
    } else {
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
