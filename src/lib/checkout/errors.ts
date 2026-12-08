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
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";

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

/** One failure (src/lib/actions/classify.ts) → the checkout's message. Every code is a case: a new one fails lint. */
export function checkoutFailure(
  failure: HandledFailure,
): Extract<CheckoutActionFailure, { kind: "failed" }> {
  const failed = (key: CheckoutErrorKey) => ({ kind: "failed", key }) as const;
  switch (failure.code) {
    case "VALIDATION":
      return failed("checkout.errors.invalid");
    case "NOT_FOUND":
      return failed("checkout.errors.locationGone");
    case "FORBIDDEN":
      return failed("checkout.errors.forbidden");
    case "CONFLICT": {
      const reason = CHECKOUT_CONFLICT_REASONS.find(
        (r) => r === failure.reason,
      );
      return failed(
        reason ? `errors.conflict.reason.${reason}` : "errors.conflict.message",
      );
    }
    case "NETWORK":
    case "INTERNAL":
      return failed("checkout.errors.generic");
  }
}

export function mapCheckoutActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): CheckoutActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return checkoutFailure(failure);
}
