/**
 * What the checkout screen orders (D9-A1; decision 012 §2, §7). Pure, no React.
 *
 * From the checkout view, the modes chosen on the screen (`?direct=`, src/lib/cart/modes.ts) and whether card
 * payment exists yet, every supplier group gets ONE state:
 *
 *   ordered            part of this order — one sub-order
 *   card_unavailable   card is the mode, and card payment is not built yet (D11-B2)
 *   out_of_stock       the supplier has too little for a line: change the cart first
 *   stock_unknown      the supplier's stock API did not answer: try again later
 *
 * Groups that are not ordered stay in the cart (`placeOrder` orders only the groups it is sent).
 *
 * While card payment is off, `direct` is the ONLY mode there is: a group under an active contract is direct
 * whatever the URL says, and a group without one cannot be ordered at all (`card_unavailable` — named before
 * a stock problem, because solving the stock problem would not make it orderable).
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
 * Card payment at checkout: ON since D10-A3 — the payment integration (D11-B2) starts a payment and answers
 * `paymentRedirectUrl`, and the gateway's hosted card page answers. A server-side constant — the page passes it to
 * the screen. The `cardEnabled = false` paths below (and the `card_unavailable` state) are no longer reached from the
 * real page; they stay until a separate cleanup.
 */
export const CARD_CHECKOUT_ENABLED = true;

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
  if (mode === "platform" && !cardEnabled) return "card_unavailable";
  // What the buyer can act on comes first (the same order as the view's own availability).
  if (group.availability === "out_of_stock") return "out_of_stock";
  if (group.availability === "unknown") return "stock_unknown";
  return "ordered";
}

function modeOf(
  group: CheckoutGroup,
  choice: DirectChoice,
  cardEnabled: boolean,
): PurchaseMode {
  // `direct` only where the view allows it (an active contract), whatever the URL says.
  if (!group.modes.includes("direct")) return "platform";
  // Without card payment a contract group has one mode.
  if (!cardEnabled) return "direct";
  return modeOfGroup(group, choice);
}

export function selectCheckout(
  view: CheckoutView,
  choice: DirectChoice,
  cardEnabled: boolean,
): CheckoutSelection {
  const groups = view.groups.map((group): SelectedGroup => {
    const mode = modeOf(group, choice, cardEnabled);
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

/**
 * The `?direct=` value the checkout's address must have while card payment is off: every group that can be
 * direct, in the view's order. `null` = the address already says so (or card payment is on: the buyer's
 * choice stands). No parameter at all already means "direct under an active contract" (modes.ts).
 */
export function forcedDirectParam(
  view: CheckoutView,
  current: string | null,
  cardEnabled: boolean,
): string | null {
  if (cardEnabled || current === null) return null;
  const forced = view.groups
    .filter((group) => group.modes.includes("direct"))
    .map((group) => group.supplierOrgId)
    .join(",");
  return forced === current ? null : forced;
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
