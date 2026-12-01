/**
 * Sub-order numbers are the order number plus `-1`, `-2` … `-N` (one per supplier, in supplier-name order at
 * checkout). Sorted as plain text, `-10` comes before `-2`; this compares the numeric suffix instead, so every list
 * and e-mail shows the sub-orders of one order in the order they were numbered.
 */

/** The `N` of `ORD-2026-000123-N`; `NaN` when the number has no numeric suffix. */
export function subOrderSequence(number: string): number {
  const suffix = number.slice(number.lastIndexOf("-") + 1);
  return /^\d+$/.test(suffix) ? Number(suffix) : Number.NaN;
}

/** For `Array.prototype.sort`: by the numeric suffix; numbers without one last, then as plain text. */
export function compareSubOrderNumbers(a: string, b: string): number {
  const x = subOrderSequence(a);
  const y = subOrderSequence(b);
  if (Number.isNaN(x) || Number.isNaN(y)) {
    if (Number.isNaN(x) !== Number.isNaN(y)) return Number.isNaN(x) ? 1 : -1;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  return x - y || (a < b ? -1 : a > b ? 1 : 0);
}
