"use server";
/**
 * Server Actions of the buyer's cart (D8-A1; the domain is D8-B1, `cart.ts`; matrix: cart.addItem /
 * .updateItem / .removeItem).
 *
 * Writes only — the cart is read in Server Components (`getCart` inside `withTx(actor)`, rule 4). An action
 * contains no business logic: validate (Zod, in `actorAction`), resolve the actor from the session, open the
 * transaction, call the domain function. The cart is the actor's own organization's: the input only says WHICH
 * product (rule 3 — the organization is never in the input).
 *
 * Each action answers the whole `CartView` after the change — the contract the cart screens draw from (it
 * holds nothing internal: lines, prices, the supplier's name, the contract state).
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors? } }` (safe-action.ts): NOT_FOUND
 * when the product is not (any more) visible to the buyer or the line is gone, VALIDATION with
 * `fieldErrors.quantity` when the line would break the product's minimum / step / maximum, FORBIDDEN for an
 * organization that is not a buyer.
 */
import {
  addCartItemSchema,
  removeCartItemSchema,
  updateCartItemSchema,
} from "@/lib/schemas/cart";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import {
  addCartItem,
  removeCartItem,
  updateCartItem,
} from "@/server/domain/cart";

/** ADDS the quantity to the product's line (creating the line if there is none). */
export const addCartItemAction = actorAction
  .inputSchema(addCartItemSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => addCartItem(tx, ctx.actor, parsedInput)),
  );

/** SETS the line to exactly this quantity. */
export const updateCartItemAction = actorAction
  .inputSchema(updateCartItemSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => updateCartItem(tx, ctx.actor, parsedInput)),
  );

/** Takes the product out of the cart; a line that is already gone is not an error. */
export const removeCartItemAction = actorAction
  .inputSchema(removeCartItemSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => removeCartItem(tx, ctx.actor, parsedInput)),
  );
