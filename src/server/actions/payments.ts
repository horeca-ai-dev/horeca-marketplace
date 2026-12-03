"use server";
/**
 * Server Action of the card payment (D11-A5, the order screens' „Platite"; the service is D11-B2,
 * `src/server/payments/pay-order.ts`; contract `src/lib/schemas/payment.ts`; matrix: payment.payByCard).
 *
 * A thin wrapper with no business logic: validate (Zod, `payOrderSchema`), resolve the actor from the session,
 * call `payOrder`. Like `placeOrderAction` it opens NO transaction: `payOrder` calls the gateway — an external
 * call, which must not run inside a transaction (rule 11) — and opens its own.
 *
 * Answers `PayOrderResult`: `redirect` (the gateway's hosted card page) or `unavailable` (the gateway did not
 * answer; nothing changed). Errors reach the client as `{ serverError: { code, message, reason? } }`
 * (safe-action.ts): NOT_FOUND (another buyer's or an unknown order), CONFLICT with `NOTHING_TO_PAY`. A malformed
 * id is rejected here by Zod (`validationErrors`) before `payOrder` is called.
 */
import { payOrderSchema } from "@/lib/schemas/payment";
import { actorAction } from "@/server/actions/safe-action";
import { payOrder } from "@/server/payments/pay-order";

export const payOrderAction = actorAction
  .inputSchema(payOrderSchema)
  .action(({ ctx, parsedInput }) => payOrder(ctx.actor, parsedInput));
