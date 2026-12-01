/**
 * The idempotency key of a checkout attempt (D9-A1; decision 11.8 step 2). Pure, no React.
 *
 * `placeOrder` answers the SAME order for the same key with the same input (a double click, a retry after a
 * lost answer), and refuses the same key with a DIFFERENT input. So the key belongs to one confirmed order
 * draft:
 *
 *   the same draft again (double click, retry)        → the same key → at most one order
 *   another draft (mode, location, a `changed` view)  → a new key
 *
 * A new key for another draft cannot order the same goods twice: the ordered lines leave the cart with the
 * first order, so a second request for them answers `changed`.
 */
import type { OrderDraft } from "./selection";

export type Attempt = { key: string; fingerprint: string };

/** The draft in one canonical text: groups by supplier, lines by product (the order on screen does not matter). */
export function fingerprintOf(draft: OrderDraft): string {
  return JSON.stringify([
    draft.deliveryLocationId,
    [...draft.groups]
      .sort((a, b) => a.supplierOrgId.localeCompare(b.supplierOrgId))
      .map((group) => [
        group.supplierOrgId,
        group.mode,
        [...group.lines]
          .sort((a, b) => a.productId.localeCompare(b.productId))
          .map((line) => [line.productId, line.quantity, line.unitPriceCents]),
      ]),
  ]);
}

/** The attempt to send this draft with: the previous one when the draft is the same, else a new key. */
export function attemptFor(
  previous: Attempt | null,
  draft: OrderDraft,
  newKey: () => string,
): Attempt {
  const fingerprint = fingerprintOf(draft);
  return previous?.fingerprint === fingerprint
    ? previous
    : { key: newKey(), fingerprint };
}
