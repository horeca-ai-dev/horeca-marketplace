/**
 * The checkout (D9-A1): what a failed `placeOrderAction` means for the buyer. Pure, no React.
 *
 * Catalogue keys only — the server's messages are English; users read Montenegrin. Shown above the confirm
 * button. (`status: "changed"` is not an error: it is a normal answer, handled by the screen.)
 *
 *   no answer (network)       → generic      (the same key is sent again on a retry: never two orders)
 *   Zod / VALIDATION          → invalid      (a product's minimum or step changed, or the page is stale)
 *   NOT_FOUND                 → locationGone (the only thing looked up by id is the delivery location)
 *   FORBIDDEN                 → forbidden    (the active organization is not a buyer)
 *   CONFLICT with a reason    → the reason's own text (archived location, own company, contract not active)
 *   CONFLICT without          → the shared "it changed meanwhile" message
 *   UNAUTHENTICATED           → the caller sends the user to the login page
 */
const CHECKOUT_CONFLICT_REASONS = [
  "DELIVERY_LOCATION_ARCHIVED",
  "SAME_COMPANY",
  "AGREEMENT_STATE_INVALID",
] as const;
type CheckoutConflictReason = (typeof CHECKOUT_CONFLICT_REASONS)[number];

export type CheckoutErrorKey =
  | `checkout.errors.${"generic" | "invalid" | "locationGone" | "forbidden"}`
  | `errors.conflict.reason.${CheckoutConflictReason}`
  | "errors.conflict.message";

export type CheckoutActionFailure =
  { kind: "unauthenticated" } | { kind: "failed"; key: CheckoutErrorKey };

type ActionErrorLike = { code: string; reason?: string };

export function mapCheckoutActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): CheckoutActionFailure {
  const failed = (key: CheckoutErrorKey) => ({ kind: "failed", key }) as const;
  // undefined: the request itself failed (network) — nothing more is known.
  if (!result) return failed("checkout.errors.generic");
  if (result.validationErrors) return failed("checkout.errors.invalid");
  const error = result.serverError;
  switch (error?.code) {
    case "VALIDATION":
      return failed("checkout.errors.invalid");
    case "UNAUTHENTICATED":
      return { kind: "unauthenticated" };
    case "NOT_FOUND":
      return failed("checkout.errors.locationGone");
    case "FORBIDDEN":
      return failed("checkout.errors.forbidden");
    case "CONFLICT": {
      const reason = CHECKOUT_CONFLICT_REASONS.find((r) => r === error.reason);
      return failed(
        reason ? `errors.conflict.reason.${reason}` : "errors.conflict.message",
      );
    }
    default:
      return failed("checkout.errors.generic");
  }
}
