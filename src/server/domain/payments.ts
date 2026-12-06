/**
 * Payment reads (matrix: payment.view — every buyer member for its own orders, the platform for all). The contract is
 * `src/lib/schemas/payment.ts`. Starting a payment is `src/server/payments/pay-order.ts`; recording one is the
 * worker's (`jobs/payment-event.ts`) — nothing here writes.
 *
 * Read only, called by Server Components inside `withTx(actor)` (rules 2 and 4). The query says the actor's scope
 * itself — the order must be the buyer's own, the platform reads every order — and RLS (`orders`, `payments`) is the
 * second line. Another buyer's order and a malformed id are NotFound (rule 6), like `getOrder`.
 */
import { and, asc, eq } from "drizzle-orm";
import {
  getOrderPaymentsSchema,
  type GetOrderPaymentsInput,
  type OrderPayments,
} from "@/lib/schemas/payment";
import { orders, payments } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { NotFound } from "./errors";
import { assertCan } from "./policy";

/** The card payment attempts of one order, oldest first. No attempt yet (or a direct-only order) → an empty list. */
export async function getOrderPayments(
  tx: Tx,
  actor: Actor,
  rawInput: GetOrderPaymentsInput,
): Promise<OrderPayments> {
  assertCan(actor, "payment.view");
  // A malformed id is "no such order" (404), like getOrder — not a Validation error page.
  const parsed = getOrderPaymentsSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  const { orderId } = parsed.data;

  // The order first: an order in scope with no attempts is an empty list, one out of scope is NotFound.
  const [order] = await tx
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId),
        actor.orgType === "platform"
          ? undefined
          : eq(orders.buyerOrgId, actor.orgId),
      ),
    );
  if (!order) throw new NotFound();

  const rows = await tx
    .select({
      id: payments.id,
      status: payments.status,
      amountCents: payments.amountCents,
      refundedCents: payments.refundedCents,
      failureCode: payments.failureCode,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .where(eq(payments.orderId, orderId))
    .orderBy(asc(payments.createdAt), asc(payments.id));

  return {
    attempts: rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}
