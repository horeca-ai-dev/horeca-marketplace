/**
 * The cart (D8-A1): what a failed cart action means for the buyer. Pure, no React.
 *
 * Catalogue keys only — the server's messages are English; users read Montenegrin. The message is shown
 * next to the control the buyer used (the tile, the product page's add area, the cart line), never in a toast.
 *
 *   no answer (network)            → generic
 *   Zod or the domain: VALIDATION  → quantity   (the only input is the quantity: minimum / step / maximum;
 *                                                the caller fills in the product's numbers)
 *   NOT_FOUND                      → notFound   (the product was deactivated or archived, its supplier was
 *                                                suspended, or the line is already gone)
 *   FORBIDDEN                      → forbidden  (the active organization is not a buyer)
 *   CONFLICT                       → the shared "it changed meanwhile" message (the cart services give no reason)
 *   UNAUTHENTICATED                → the caller sends the user to the login page
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";

export type CartErrorKey =
  | `cart.errors.${"quantity" | "notFound" | "forbidden" | "generic"}`
  | "errors.conflict.message";

export type CartActionFailure =
  { kind: "unauthenticated" } | { kind: "failed"; key: CartErrorKey };

type ActionErrorLike = { code: string };

/** One failure (src/lib/actions/classify.ts) → the cart's message. Every code is a case: a new one fails lint. */
export function cartFailure(failure: HandledFailure): CartActionFailure {
  const failed = (key: CartErrorKey) => ({ kind: "failed", key }) as const;
  switch (failure.code) {
    case "VALIDATION":
      return failed("cart.errors.quantity");
    case "NOT_FOUND":
      return failed("cart.errors.notFound");
    case "FORBIDDEN":
      return failed("cart.errors.forbidden");
    case "CONFLICT":
      return failed("errors.conflict.message");
    case "NETWORK":
    case "INTERNAL":
      return failed("cart.errors.generic");
  }
}

export function mapCartActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): CartActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return cartFailure(failure);
}
