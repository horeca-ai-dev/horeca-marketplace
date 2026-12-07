/**
 * What the checkout screen orders (D9-A1; decision 012 §2, §7). Pure, no React.
 *
 * From the checkout view and the modes chosen on the screen (`?direct=`, src/lib/cart/modes.ts), every supplier
 * group gets ONE mode and ONE state:
 *
 *   ordered            part of this order — one sub-order
 *   out_of_stock       the supplier has too little for a line: change the cart first
 *   stock_unknown      the supplier's stock API did not answer: try again later
 *
 * Groups that are not ordered stay in the cart (`placeOrder` orders only the groups it is sent).
 *
 * The summary's amounts are sums of the ordered groups' amounts, added by money.ts (rule 7 — the one place
 * with money arithmetic): card now / invoiced by suppliers / the order's net, VAT and gross.
 */
import { modeOfGroup, type DirectChoice } from "@/lib/cart/modes";
import type {
  CheckoutGroup,
  CheckoutView,
  PlaceOrderInput,
  PurchaseMode,
} from "@/lib/schemas/checkout";
import { sumAmounts } from "@/server/domain/money";

export type GroupState = "ordered" | "out_of_stock" | "stock_unknown";

export type SelectedGroup = {
  group: CheckoutGroup;
  mode: PurchaseMode;
  state: GroupState;
};

export type CheckoutSelection = {
  /** Every group of the view, in the view's order. */
  groups: SelectedGroup[];
  /** The number of groups that will be ordered = the number of sub-orders. */
  subOrderCount: number;
  /** The number of groups that stay in the cart. */
  leftCount: number;
  /** Σ gross of the ordered `platform` groups — charged to the card now. */
  cardGrossCents: number;
  /** Σ gross of the ordered `direct` groups — invoiced by the suppliers. */
  directGrossCents: number;
  /** The order as it would be placed: Σ of the ordered groups. */
  netCents: number;
  vatCents: number;
  grossCents: number;
};

function stateOf(group: CheckoutGroup): GroupState {
  // What the buyer can act on comes first (the same order as the view's own availability).
  if (group.availability === "out_of_stock") return "out_of_stock";
  if (group.availability === "unknown") return "stock_unknown";
  return "ordered";
}

function modeOf(group: CheckoutGroup, choice: DirectChoice): PurchaseMode {
  // `direct` only where the view allows it (an active contract), whatever the URL says.
  if (!group.modes.includes("direct")) return "platform";
  return modeOfGroup(group, choice);
}

export function selectCheckout(
  view: CheckoutView,
  choice: DirectChoice,
): CheckoutSelection {
  const groups = view.groups.map((group): SelectedGroup => ({
    group,
    mode: modeOf(group, choice),
    state: stateOf(group),
  }));
  const ordered = groups.filter((g) => g.state === "ordered");
  const sumOf = (mode: PurchaseMode) =>
    sumAmounts(ordered.filter((g) => g.mode === mode).map((g) => g.group));
  return {
    groups,
    subOrderCount: ordered.length,
    leftCount: groups.length - ordered.length,
    cardGrossCents: sumOf("platform").grossCents,
    directGrossCents: sumOf("direct").grossCents,
    ...sumAmounts(ordered.map((g) => g.group)),
  };
}

/** What `placeOrder` receives, without the idempotency key: the ordered groups exactly as shown. */
export type OrderDraft = Omit<PlaceOrderInput, "idempotencyKey">;

/** `null` when nothing can be ordered. */
export function orderDraftOf(
  selection: CheckoutSelection,
  deliveryLocationId: string,
): OrderDraft | null {
  const groups = selection.groups
    .filter((g) => g.state === "ordered")
    .map(({ group, mode }) => ({
      supplierOrgId: group.supplierOrgId,
      mode,
      lines: group.lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        vatRateBps: line.vatRateBps,
      })),
    }));
  return groups.length === 0 ? null : { deliveryLocationId, groups };
}
