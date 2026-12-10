/**
 * The checkout's addresses (D9-A1). A plain module: Server and Client Components both read it.
 *
 * The purchase mode per supplier group travels from the cart to the checkout in the same `?direct=` parameter
 * (src/lib/cart/modes.ts): no parameter = nothing chosen yet, the defaults apply.
 */
import { DIRECT_PARAM } from "@/lib/cart/modes";

export const CHECKOUT_HREF = "/kupac/nova-porudzbina";

/** `path` with the `?direct=` value of the current page, when it has one (an empty value is a choice too). */
export function withDirectChoice<P extends `/${string}`>(
  path: P,
  direct: string | null,
): P | `${P}?${string}` {
  if (direct === null) return path;
  return `${path}?${new URLSearchParams({ [DIRECT_PARAM]: direct }).toString()}`;
}

/** The page shown after an order was placed (D9-A2). */
export function orderConfirmationHref(
  orderId: string,
): `/kupac/porudzbine/${string}/potvrda` {
  return `/kupac/porudzbine/${encodeURIComponent(orderId)}/potvrda`;
}
