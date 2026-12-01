"use server";
/**
 * Server Action of the checkout (D9-A1; the services are D9-B1, `src/server/checkout/checkout.ts`; matrix:
 * checkout.placeOrder).
 *
 * A thin wrapper with no business logic: validate (Zod, `placeOrderSchema`), resolve the actor from the session,
 * call `placeOrder`. Unlike the other actions it opens NO transaction: `placeOrder` first asks the suppliers'
 * stock APIs — an external call, which must not run inside a transaction (rule 11) — and opens its own.
 *
 * Answers `PlaceOrderResult`: `placed` (also for a repeated request with the same idempotency key — the same
 * order) or `changed` (nothing ordered; the fresh view to confirm again). Errors reach the client as
 * `{ serverError: { code, message, reason?, fieldErrors? } }` (safe-action.ts).
 */
import { placeOrderSchema } from "@/lib/schemas/checkout";
import { actorAction } from "@/server/actions/safe-action";
import { placeOrder } from "@/server/checkout/checkout";

export const placeOrderAction = actorAction
  .inputSchema(placeOrderSchema)
  .action(({ ctx, parsedInput }) => placeOrder(ctx.actor, parsedInput));
