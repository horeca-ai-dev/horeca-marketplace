"use server";
/**
 * Server Actions of the sub-order status (D12-B1; the domain is `sub-order-transitions.ts`; matrix: subOrder.confirm
 * / .ship / .deliver / .cancel). The buttons of D12-A1 call `transitionSubOrderAction` with the event; which events a
 * side may use in which status is `availableSubOrderTransitions` (`src/lib/orders/sub-order-machine.ts`).
 *
 * A thin wrapper with no business logic: validate (Zod, in `actorAction`), resolve the actor from the session, open
 * the transaction, call the domain function. Answers `{ subOrderId, status }` after the change. Errors reach the
 * client as `{ serverError: { code, message, reason? } }` (safe-action.ts): NOT_FOUND (another organization's
 * sub-order; an event that is not for this side, e.g. a buyer confirming), CONFLICT with `SUB_ORDER_STATUS_INVALID`
 * (illegal in this status, or changed meanwhile) or `SUB_ORDER_NOT_PAID` (shipping an unpaid card sub-order).
 */
import { transitionSubOrderSchema } from "@/lib/schemas/order";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import { transitionSubOrder } from "@/server/domain/sub-order-transitions";

/** Confirm, ship, mark delivered or cancel (with a reason) an own sub-order. */
export const transitionSubOrderAction = actorAction
  .inputSchema(transitionSubOrderSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => transitionSubOrder(tx, ctx.actor, parsedInput)),
  );
