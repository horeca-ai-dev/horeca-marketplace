/**
 * The cart page's money (D8-A1): net / VAT / gross per line, per supplier group and for the whole cart, in
 * integer cents. Computed on the server (`cartAmounts`, src/server/checkout/cart-amounts.ts); the browser
 * only formats them (rule 7).
 */
export type Amounts = {
  netCents: number;
  vatCents: number;
  grossCents: number;
};

export type CartAmounts = {
  /** By product id — the cart's available lines only. */
  lines: Record<string, Amounts>;
  /** By supplier organization id. */
  groups: Record<string, Amounts>;
  total: Amounts;
};
