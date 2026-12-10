/**
 * The purchase mode per supplier group on the cart page (D8-A1; decision 012 §2). Pure, no React.
 *
 * The cart stores no mode (`cart_items` has no such column; `placeOrder` receives the mode with the order),
 * so the choice lives in the cart page's URL — it survives a reload and can be handed to the checkout:
 *
 *   /kupac/korpa                    nothing chosen yet → the defaults
 *   /kupac/korpa?direct=org1,org2   exactly these supplier groups are ordered directly, every other by card
 *   /kupac/korpa?direct=            every group by card (the parameter is there, the list is empty)
 *
 * Defaults (decision 012 states none; agreed on D8): `direct` where the contract is ACTIVE — that is what the
 * contract is for — and `platform` (card) everywhere else.
 *
 * `direct` is only ever possible under an active contract. An id in the URL that is not such a group — a
 * supplier no longer in the cart, a contract that ended, a made-up value — is ignored silently. The URL is
 * only the starting choice on a screen: `placeOrder` checks the contract again inside its transaction.
 */
import type { AgreementState } from "@/lib/schemas/agreement";
import type { PurchaseMode } from "@/lib/schemas/checkout";

export const DIRECT_PARAM = "direct";

/** `null` = the buyer has not chosen (no parameter): the defaults apply. */
export type DirectChoice = ReadonlySet<string> | null;

/** The parameter's value (`URLSearchParams.get`) → the supplier ids chosen for direct mode. */
export function readDirectChoice(
  value: string | null | undefined,
): DirectChoice {
  if (value === null || value === undefined) return null;
  return new Set(
    value
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

/** The mode a group is shown in. Without an active contract it is always `platform`, whatever the URL says. */
export function modeOfGroup(
  group: { supplierOrgId: string; agreement: Pick<AgreementState, "status"> },
  choice: DirectChoice,
): PurchaseMode {
  if (group.agreement.status !== "active") return "platform";
  if (choice === null) return "direct";
  return choice.has(group.supplierOrgId) ? "direct" : "platform";
}

/**
 * The parameter's new value after one group's mode was chosen. `activeSupplierIds` = the cart's groups with
 * an active contract, in the cart's order; only they can appear in the value, so stale ids drop out here.
 */
export function directParamAfter(
  activeSupplierIds: readonly string[],
  choice: DirectChoice,
  supplierOrgId: string,
  mode: PurchaseMode,
): string {
  return activeSupplierIds
    .filter((id) =>
      id === supplierOrgId
        ? mode === "direct"
        : choice === null || choice.has(id),
    )
    .join(",");
}
