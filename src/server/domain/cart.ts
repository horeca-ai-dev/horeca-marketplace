/**
 * Cart services (matrix: cart.view / .addItem / .updateItem / .removeItem) — D8-B1.
 *
 * D8-B1a: the final signatures with STUB bodies, so the cart screen (D8-A1) can be written now. Reads answer an empty
 * cart; writes throw "not implemented". The real services (one cart per buyer organization, min quantity and step
 * checks, `PricingResolver` with the base price, the group's contract state from `agreement.view`) arrive with D8-B1.
 * Every function is `(tx, actor, input)` and runs inside the caller's transaction (withTx(actor)).
 */
import {
  addCartItemSchema,
  removeCartItemSchema,
  updateCartItemSchema,
  type AddCartItemInput,
  type CartView,
  type RemoveCartItemInput,
  type UpdateCartItemInput,
} from "@/lib/schemas/cart";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D8-B1)`);

const EMPTY_CART: CartView = { groups: [], lineCount: 0, totalCents: 0 };

/** The buyer organization's cart, grouped by supplier, each group with its contract state. */
export async function getCart(_tx: Tx, actor: Actor): Promise<CartView> {
  assertCan(actor, "cart.view");
  return EMPTY_CART;
}

/** Number of lines in the cart — the light query for the header badge. */
export async function getCartCount(_tx: Tx, actor: Actor): Promise<number> {
  assertCan(actor, "cart.view");
  return 0;
}

/** Adds to the product's line (creating it); answers the whole cart. */
export async function addCartItem(
  _tx: Tx,
  actor: Actor,
  rawInput: AddCartItemInput,
): Promise<CartView> {
  assertCan(actor, "cart.addItem");
  parseInput(addCartItemSchema, rawInput);
  throw notImplemented("addCartItem");
}

/** Sets the line to an exact quantity; answers the whole cart. */
export async function updateCartItem(
  _tx: Tx,
  actor: Actor,
  rawInput: UpdateCartItemInput,
): Promise<CartView> {
  assertCan(actor, "cart.updateItem");
  parseInput(updateCartItemSchema, rawInput);
  throw notImplemented("updateCartItem");
}

/** Removes the product's line; answers the whole cart. */
export async function removeCartItem(
  _tx: Tx,
  actor: Actor,
  rawInput: RemoveCartItemInput,
): Promise<CartView> {
  assertCan(actor, "cart.removeItem");
  parseInput(removeCartItemSchema, rawInput);
  throw notImplemented("removeCartItem");
}
