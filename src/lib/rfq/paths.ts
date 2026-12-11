/**
 * The addresses of the request-for-quote screens (stretch S5, S5-A1 / S5-A2; ADR 019). A plain module: Server and
 * Client Components both read it.
 *
 *   /kupac/zahtjevi            the buyer's own RFQs          /dobavljac/zahtjevi           the supplier's inbox
 *   /kupac/zahtjevi/novi       the form                      /dobavljac/zahtjevi/<id>      one RFQ + the own quote
 *   /kupac/zahtjevi/<id>       one RFQ + the quote comparison
 */
export const RFQ_PATH = {
  buyer: "/kupac/zahtjevi",
  supplier: "/dobavljac/zahtjevi",
} as const;

export type RfqSide = keyof typeof RFQ_PATH;

export const NEW_RFQ_HREF = "/kupac/zahtjevi/novi";

/** One RFQ's own page (a detail too long for the side panel). */
export function rfqHref<S extends RfqSide>(
  side: S,
  rfqId: string,
): `${(typeof RFQ_PATH)[S]}/${string}` {
  return `${RFQ_PATH[side]}/${encodeURIComponent(rfqId)}`;
}

/** The buyer's order list with this order's panel open — where the accepted quote's order is read. */
export function buyerOrderHref(orderId: string): `/kupac/porudzbine?${string}` {
  return `/kupac/porudzbine?${new URLSearchParams({ open: orderId }).toString()}`;
}
