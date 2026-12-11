/**
 * Accepting a quote (S5-A2, ADR 019 §5): which purchase modes the dialog offers, and where the buyer goes once the
 * order exists. Pure, no React.
 *
 * The domain decides the modes (`RfqQuoteView.acceptModes`: `platform` always, `direct` only under an active
 * contract). The dialog shows BOTH options, like the cart (DESIGN.md → "Purchase mode per supplier group"): one
 * that is not offered stays visible, switched off, with the reason — it can never be chosen or sent.
 */
import { orderConfirmationHref } from "@/lib/checkout/href";
import {
  PURCHASE_MODES,
  type PlacedOrder,
  type PurchaseMode,
} from "@/lib/schemas/checkout";

export type AcceptOption = { mode: PurchaseMode; available: boolean };

/** Card first, as in the cart. */
const ORDER: readonly PurchaseMode[] = ["platform", "direct"];

export function acceptOptions(
  acceptModes: readonly PurchaseMode[],
): AcceptOption[] {
  return ORDER.map((mode) => ({
    mode,
    available: acceptModes.includes(mode),
  }));
}

/**
 * The mode chosen when the dialog opens — the cart's default: `direct` when it is possible (the contract is why the
 * buyer has one), else `platform`. `null`: nothing can be accepted (the page shows no accept button then).
 */
export function initialAcceptMode(
  acceptModes: readonly PurchaseMode[],
): PurchaseMode | null {
  // Only modes this code knows: a value from a newer server is never preselected.
  const known = PURCHASE_MODES.filter((mode) => acceptModes.includes(mode));
  if (known.includes("direct")) return "direct";
  return known[0] ?? null;
}

export type AfterAccept =
  /** A card order: the gateway's hosted page (another origin — a full page load). */
  | { kind: "pay"; url: string }
  /** A card order whose payment could not start: the order's page, which offers „Platite“. */
  | { kind: "order"; href: `/kupac/porudzbine/${string}/potvrda` }
  /** Nothing to pay here (direct): stay on the RFQ, which now links the order. */
  | { kind: "stay" };

export function afterAccept(
  order: Pick<PlacedOrder, "id" | "platformGrossCents" | "paymentRedirectUrl">,
): AfterAccept {
  if (order.paymentRedirectUrl) {
    return { kind: "pay", url: order.paymentRedirectUrl };
  }
  if (order.platformGrossCents > 0) {
    return { kind: "order", href: orderConfirmationHref(order.id) };
  }
  return { kind: "stay" };
}
