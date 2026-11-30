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
export type CartErrorKey =
  | `cart.errors.${"quantity" | "notFound" | "forbidden" | "generic"}`
  | "errors.conflict.message";

export type CartActionFailure =
  { kind: "unauthenticated" } | { kind: "failed"; key: CartErrorKey };

type ActionErrorLike = { code: string };

export function mapCartActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): CartActionFailure {
  const failed = (key: CartErrorKey) => ({ kind: "failed", key }) as const;
  // undefined: the request itself failed (network) — nothing more is known.
  if (!result) return failed("cart.errors.generic");
  if (result.validationErrors) return failed("cart.errors.quantity");
  switch (result.serverError?.code) {
    case "VALIDATION":
      return failed("cart.errors.quantity");
    case "UNAUTHENTICATED":
      return { kind: "unauthenticated" };
    case "NOT_FOUND":
      return failed("cart.errors.notFound");
    case "FORBIDDEN":
      return failed("cart.errors.forbidden");
    case "CONFLICT":
      return failed("errors.conflict.message");
    default:
      return failed("cart.errors.generic");
  }
}
