/**
 * What the checkout screen orders (D9-A1; decision 012 §2, §7). Pure, no React.
 *
 * From the checkout view, the modes chosen on the screen (`?direct=`, src/lib/cart/modes.ts) and whether card
 * payment exists yet, every supplier group gets ONE state:
 *
 *   ordered            part of this order — one sub-order
 *   out_of_stock       the supplier has too little for a line: change the cart first
 *   stock_unknown      the supplier's stock API did not answer: try again later
 *   card_unavailable   the chosen mode is card, and card payment is not built yet (D11-B2)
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

/**
 * Card payment at checkout: off until the payment integration (D11-B2) starts a payment and answers
 * `paymentRedirectUrl`. A server-side constant — the page passes it to the screen.
 */
export const CARD_CHECKOUT_ENABLED = false;

export type GroupState =
  "ordered" | "out_of_stock" | "stock_unknown" | "card_unavailable";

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

function stateOf(
  group: CheckoutGroup,
  mode: PurchaseMode,
  cardEnabled: boolean,
): GroupState {
  // What the buyer can act on comes first (the same order as the view's own availability).
  if (group.availability === "out_of_stock") return "out_of_stock";
  if (group.availability === "unknown") return "stock_unknown";
  if (mode === "platform" && !cardEnabled) return "card_unavailable";
  return "ordered";
}

export function selectCheckout(
  view: CheckoutView,
  choice: DirectChoice,
  cardEnabled: boolean,
): CheckoutSelection {
  const groups = view.groups.map((group): SelectedGroup => {
    // `direct` only where the view allows it (an active contract), whatever the URL says.
    const wanted = modeOfGroup(group, choice);
    const mode = group.modes.includes(wanted) ? wanted : "platform";
    return { group, mode, state: stateOf(group, mode, cardEnabled) };
  });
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
      })),
    }));
  return groups.length === 0 ? null : { deliveryLocationId, groups };
}
