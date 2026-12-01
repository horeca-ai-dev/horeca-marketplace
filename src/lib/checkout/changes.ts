/**
 * What changed between the checkout view the buyer confirmed and the fresh one `placeOrder` answered with
 * (`status: "changed"` — nothing was ordered; D9-A1, decision 11.8 step 5). Pure, no React.
 *
 * The screen lists these changes and asks the buyer to confirm again. Per supplier group:
 *
 *   gone            the group is no longer in the cart
 *   availability    it can no longer be ordered: the supplier has too little, or did not answer
 *   directLost      direct mode was possible and is not any more (the contract is not active)
 *   lines           price / quantity changed, a line went away, a line is new
 *
 * A group with none of these is not listed. An empty list is possible (e.g. only the chosen mode was refused
 * in a way the two views do not show): the screen then shows its general sentence alone.
 */
import type {
  CheckoutGroup,
  CheckoutGroupAvailability,
  CheckoutView,
} from "@/lib/schemas/checkout";

export type LineChange =
  | { kind: "price"; name: string; oldCents: number; newCents: number }
  | { kind: "quantity"; name: string; oldQuantity: number; newQuantity: number }
  | { kind: "removed"; name: string }
  | { kind: "added"; name: string };

export type GroupChange = {
  supplierOrgId: string;
  supplierName: string;
  gone: boolean;
  /** Set when the group could be ordered before and cannot now. */
  availability: Exclude<CheckoutGroupAvailability, "ok"> | null;
  directLost: boolean;
  lines: LineChange[];
};

function lineChanges(
  before: CheckoutGroup | undefined,
  after: CheckoutGroup,
): LineChange[] {
  const changes: LineChange[] = [];
  const old = new Map((before?.lines ?? []).map((l) => [l.productId, l]));
  for (const line of after.lines) {
    const was = old.get(line.productId);
    if (!was) {
      changes.push({ kind: "added", name: line.name });
      continue;
    }
    if (was.unitPriceCents !== line.unitPriceCents) {
      changes.push({
        kind: "price",
        name: line.name,
        oldCents: was.unitPriceCents,
        newCents: line.unitPriceCents,
      });
    }
    if (was.quantity !== line.quantity) {
      changes.push({
        kind: "quantity",
        name: line.name,
        oldQuantity: was.quantity,
        newQuantity: line.quantity,
      });
    }
  }
  const now = new Set(after.lines.map((l) => l.productId));
  for (const line of before?.lines ?? []) {
    if (!now.has(line.productId)) {
      changes.push({ kind: "removed", name: line.name });
    }
  }
  return changes;
}

export function checkoutChanges(
  before: CheckoutView,
  after: CheckoutView,
): GroupChange[] {
  const changes: GroupChange[] = [];
  const old = new Map(before.groups.map((g) => [g.supplierOrgId, g]));
  for (const group of after.groups) {
    const was = old.get(group.supplierOrgId);
    const change: GroupChange = {
      supplierOrgId: group.supplierOrgId,
      supplierName: group.supplierName,
      gone: false,
      availability:
        group.availability !== "ok" && was?.availability === "ok"
          ? group.availability
          : null,
      directLost:
        was !== undefined &&
        was.modes.includes("direct") &&
        !group.modes.includes("direct"),
      lines: lineChanges(was, group),
    };
    if (change.availability || change.directLost || change.lines.length > 0) {
      changes.push(change);
    }
  }
  const now = new Set(after.groups.map((g) => g.supplierOrgId));
  for (const group of before.groups) {
    if (!now.has(group.supplierOrgId)) {
      changes.push({
        supplierOrgId: group.supplierOrgId,
        supplierName: group.supplierName,
        gone: true,
        availability: null,
        directLost: false,
        lines: [],
      });
    }
  }
  return changes;
}
