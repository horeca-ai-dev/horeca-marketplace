/**
 * The quantity rules of the QuantityStepper (D7-A2; DESIGN.md → Components): a buyer orders at least the
 * product's minimum, in multiples of its step. The database guarantees that the minimum is itself a multiple
 * of the step (CHECK `products_qty_rules`), so every valid quantity is a multiple of the step.
 *
 * Pure functions, for the UI only — the cart service checks the same rule again on the server (D8-B1).
 */

/**
 * The largest quantity of one cart line. The same number as the private `quantity` schema in
 * `src/lib/schemas/cart.ts` (`.max(100_000)`), which is not exported — replace this with an import once it is.
 */
export const MAX_ORDER_QUANTITY = 100_000;

export type QuantityRules = {
  minOrderQty: number;
  orderStep: number;
  /** Defaults to MAX_ORDER_QUANTITY. */
  max?: number;
};

/** The largest valid quantity: the last multiple of the step that is not above `max` (never below the minimum). */
export function maxQuantity({
  minOrderQty,
  orderStep,
  max = MAX_ORDER_QUANTITY,
}: QuantityRules): number {
  return Math.max(minOrderQty, Math.floor(max / orderStep) * orderStep);
}

/**
 * The valid quantity for whatever was typed: rounded DOWN to a multiple of the step (a buyer never gets more
 * than they typed), then kept between the minimum and the maximum. Not a number → the minimum.
 */
export function clampQuantity(value: number, rules: QuantityRules): number {
  if (!Number.isFinite(value)) return rules.minOrderQty;
  const onStep = Math.floor(value / rules.orderStep) * rules.orderStep;
  return Math.min(maxQuantity(rules), Math.max(rules.minOrderQty, onStep));
}

/** One step up; stays at the maximum. */
export function nextQuantity(current: number, rules: QuantityRules): number {
  return clampQuantity(clampQuantity(current, rules) + rules.orderStep, rules);
}

/** One step down; stays at the minimum. */
export function previousQuantity(
  current: number,
  rules: QuantityRules,
): number {
  return clampQuantity(clampQuantity(current, rules) - rules.orderStep, rules);
}
