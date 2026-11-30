/**
 * Checkout services (matrix: cart.view for the view, checkout.placeOrder for the order) — D9-B1, decision 11.8 as
 * changed by decision 012 §4 and §7.
 *
 * D9-B1a: the final signatures with STUB bodies, so the checkout screen (D9-A1) can be written now. `getCheckout`
 * answers an empty view; `placeOrder` validates its input and throws "not implemented". The real services arrive with
 * D9-B1b.
 *
 * Why not `(tx, actor, input)` like the domain services (rule 2): both functions first ask every supplier's stock API
 * (2–3 s) — an external call, which must never run inside a transaction (rule 11). So, like `searchProducts`, they
 * take the actor and open their own transactions (`withTx(actor)`): the stock check before, then one checkout
 * transaction (`createOrder(tx, …)` in the domain layer, D9-B1b) that revalidates our own data. The Server Action
 * resolves the actor and calls them; it opens no transaction itself.
 */
import {
  placeOrderSchema,
  type CheckoutView,
  type PlaceOrderInput,
  type PlaceOrderResult,
} from "@/lib/schemas/checkout";
import type { Actor } from "@/server/domain/actor";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D9-B1)`);

const EMPTY_CHECKOUT: CheckoutView = {
  groups: [],
  netCents: 0,
  vatCents: 0,
  grossCents: 0,
};

/** The cart's supplier groups with VAT, contract state, allowed modes and a fresh stock answer per group. */
export async function getCheckout(actor: Actor): Promise<CheckoutView> {
  assertCan(actor, "cart.view");
  return EMPTY_CHECKOUT;
}

/** Places one order from the chosen groups — or answers `changed` with a fresh view (nothing ordered). */
export async function placeOrder(
  actor: Actor,
  rawInput: PlaceOrderInput,
): Promise<PlaceOrderResult> {
  assertCan(actor, "checkout.placeOrder");
  parseInput(placeOrderSchema, rawInput);
  throw notImplemented("placeOrder");
}
