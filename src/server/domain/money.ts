/**
 * Money — the ONLY place where amounts are multiplied, divided or rounded (D2-B3, CLAUDE.md rule 7).
 * Specification: docs/decisions-9-11/money-rules.md · test vectors: money-vectors.json.
 *
 *   amounts   integer cents (EUR), JS `number` (exact up to 2^53; the database column is bigint)
 *   rates     basis points: 2100 = 21 %
 *   rounding  half-up, in exactly two places: VAT once per LINE, commission once per SUB-ORDER (on net)
 *
 * `amount × rate` is computed with BigInt, so the intermediate product never loses precision.
 * Everything else (sub-order and order totals, payable) is a sum or difference of rounded integers.
 */

export type Cents = number;
export type BasisPoints = number;

// BigInt(…) calls date from the ES2017 target (no literals like 10_000n then); ES2022 allows literals, these stay.
const ZERO = BigInt(0);
const TWO = BigInt(2);
const BPS = BigInt(10_000);

function assertCents(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `${name} must be a non-negative integer number of cents, got ${value}`,
    );
  }
}

function assertBps(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new RangeError(
      `${name} must be an integer between 0 and 10000 basis points, got ${value}`,
    );
  }
}

function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError("Amount exceeds the safe integer range");
  return Number(value);
}

/**
 * Integer division rounded half-up: floor((2n + d) / (2d)), for n ≥ 0 and d > 0.
 * Example: 105 / 10 = 10.5 → 11 (half-even would give 10).
 */
export function roundDiv(n: bigint, d: bigint): bigint {
  if (n < ZERO || d <= ZERO)
    throw new RangeError("roundDiv expects n >= 0 and d > 0");
  return (TWO * n + d) / (TWO * d); // BigInt division truncates, which is floor for non-negative values
}

export type LineInput = {
  unitPriceCents: Cents;
  quantity: number;
  vatRateBps: BasisPoints;
};
export type LineAmounts = {
  netCents: Cents;
  vatCents: Cents;
  grossCents: Cents;
};

/** One order line: net exact, VAT rounded once (rounding #1), gross = net + VAT. */
export function lineAmounts({
  unitPriceCents,
  quantity,
  vatRateBps,
}: LineInput): LineAmounts {
  assertCents(unitPriceCents, "unitPriceCents");
  if (!Number.isSafeInteger(quantity) || quantity < 1)
    throw new RangeError(
      `quantity must be a positive integer, got ${quantity}`,
    );
  assertBps(vatRateBps, "vatRateBps");

  const net = BigInt(unitPriceCents) * BigInt(quantity);
  const vat = roundDiv(net * BigInt(vatRateBps), BPS);
  return {
    netCents: toSafeNumber(net),
    vatCents: toSafeNumber(vat),
    grossCents: toSafeNumber(net + vat),
  };
}

/** Sub-order or order totals: sums of already-rounded amounts — never re-rounded. */
export function sumAmounts(parts: readonly LineAmounts[]): LineAmounts {
  let net = ZERO;
  let vat = ZERO;
  for (const p of parts) {
    net += BigInt(p.netCents);
    vat += BigInt(p.vatCents);
  }
  return {
    netCents: toSafeNumber(net),
    vatCents: toSafeNumber(vat),
    grossCents: toSafeNumber(net + vat),
  };
}

/** Platform commission on the sub-order NET (rounding #2). */
export function commissionCents(
  subOrderNetCents: Cents,
  commissionBps: BasisPoints,
): Cents {
  assertCents(subOrderNetCents, "subOrderNetCents");
  assertBps(commissionBps, "commissionBps");
  return toSafeNumber(
    roundDiv(BigInt(subOrderNetCents) * BigInt(commissionBps), BPS),
  );
}

/** What the platform owes the supplier for a sub-order: gross − commission (money-rules.md §3). */
export function payableCents(
  subOrderGrossCents: Cents,
  commission: Cents,
): Cents {
  assertCents(subOrderGrossCents, "subOrderGrossCents");
  assertCents(commission, "commission");
  if (commission > subOrderGrossCents)
    throw new RangeError("commission cannot exceed the sub-order gross");
  return subOrderGrossCents - commission;
}

// ── Purchase modes, ledger entries and payment status (decision 012, D4-B1) ─────────────────────────────

export type PurchaseMode = "direct" | "platform";

/** The four ledger entry types a sub-order produces itself (payout, adjustment, commission_payment are admin actions). */
export type SubOrderLedgerType =
  "sale" | "commission" | "sale_reversal" | "commission_reversal";

/** One ledger row to insert. Sign: + = the platform owes the supplier more (CLAUDE.md rule 9). */
export type LedgerLine = { type: SubOrderLedgerType; amountCents: number };

export type SubOrderMoney = {
  mode: PurchaseMode;
  grossCents: Cents;
  commissionCents: Cents;
};

function assertSubOrderMoney(s: SubOrderMoney): void {
  assertCents(s.grossCents, "grossCents");
  assertCents(s.commissionCents, "commissionCents");
  if (s.commissionCents > s.grossCents)
    throw new RangeError("commission cannot exceed the sub-order gross");
}

/**
 * Entries written when a sub-order is created (checkout).
 * platform: sale +gross and commission −commission (the platform owes gross − commission);
 * direct:   commission −commission only (the supplier received the money itself and now owes the commission).
 * The commission row is written even when it is 0 (a 0 bps override): the database allows `commission ≤ 0`, and
 * "every sub-order has a commission entry" keeps the ledger uniform. `sale` must be > 0, so a free order writes none.
 */
export function checkoutLedgerEntries(s: SubOrderMoney): LedgerLine[] {
  assertSubOrderMoney(s);
  const lines: LedgerLine[] = [];
  if (s.mode === "platform" && s.grossCents > 0)
    lines.push({ type: "sale", amountCents: s.grossCents });
  lines.push({ type: "commission", amountCents: -s.commissionCents });
  return lines;
}

/**
 * Entries written when a sub-order is cancelled: the exact opposite of its checkout entries, so they sum to 0.
 * direct mode never gets a `sale_reversal` — there was no `sale` to reverse.
 */
export function cancellationLedgerEntries(s: SubOrderMoney): LedgerLine[] {
  assertSubOrderMoney(s);
  const lines: LedgerLine[] = [];
  if (s.mode === "platform" && s.grossCents > 0)
    lines.push({ type: "sale_reversal", amountCents: -s.grossCents });
  lines.push({
    type: "commission_reversal",
    amountCents: s.commissionCents,
  });
  return lines;
}

/** Balance = Σ entries. It MAY be negative (a direct-mode supplier owes its commission). */
export function ledgerBalance(
  entries: readonly { amountCents: number }[],
): number {
  let sum = 0;
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amountCents))
      throw new RangeError(
        `ledger amount must be an integer, got ${e.amountCents}`,
      );
    sum += e.amountCents;
    if (!Number.isSafeInteger(sum))
      throw new RangeError("Ledger balance exceeds the safe integer range");
  }
  return sum;
}

/** Every `ledger_entry_type`: the four a sub-order writes itself and the three the platform admin records. */
export type LedgerEntryKind =
  SubOrderLedgerType | "payout" | "adjustment" | "commission_payment";

/** A supplier's totals (money-rules.md §4). Sign of the balance: + = the platform owes the supplier. */
export type SupplierLedgerTotals = {
  balanceCents: number;
  commissionCents: number;
  paidOutCents: number;
  commissionPaidCents: number;
};

function toSafeSigned(value: bigint): number {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max || value < -max)
    throw new RangeError("Ledger amount exceeds the safe integer range");
  return Number(value);
}

/**
 * A supplier's totals from its entries (D11-B1) — the entries themselves or one sum per type, the result is the same:
 *   balance         = Σ every entry (may be negative: the supplier owes the platform)
 *   commission      = −Σ (commission + commission_reversal) = Σ commission of the non-cancelled sub-orders
 *   paid out        = −Σ payout
 *   commission paid = Σ commission_payment (direct mode)
 */
export function ledgerTotals(
  entries: readonly { type: LedgerEntryKind; amountCents: number }[],
): SupplierLedgerTotals {
  let balance = ZERO;
  let commission = ZERO;
  let paidOut = ZERO;
  let commissionPaid = ZERO;
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amountCents))
      throw new RangeError(
        `ledger amount must be an integer, got ${e.amountCents}`,
      );
    const amount = BigInt(e.amountCents);
    balance += amount;
    if (e.type === "commission" || e.type === "commission_reversal")
      commission -= amount;
    else if (e.type === "payout") paidOut -= amount;
    else if (e.type === "commission_payment") commissionPaid += amount;
  }
  return {
    balanceCents: toSafeSigned(balance),
    commissionCents: toSafeSigned(commission),
    paidOutCents: toSafeSigned(paidOut),
    commissionPaidCents: toSafeSigned(commissionPaid),
  };
}

/**
 * The admin's KPIs over every supplier (D11-A2): what the platform owes (Σ of the positive balances), what suppliers
 * owe (Σ of the negative balances, as a positive number), Σ commission and Σ paid out. A positive and a negative
 * balance are NOT netted against each other: they are different suppliers.
 */
export function ledgerKpis(
  totals: readonly (SupplierLedgerTotals & {
    availableForPayoutCents: number;
  })[],
): {
  owedToSuppliersCents: number;
  awaitingCardPaymentCents: number;
  owedBySuppliersCents: number;
  commissionCents: number;
  paidOutCents: number;
} {
  let owedTo = ZERO;
  let available = ZERO;
  let owedBy = ZERO;
  let commission = ZERO;
  let paidOut = ZERO;
  for (const t of totals) {
    const balance = BigInt(t.balanceCents);
    if (balance > ZERO) owedTo += balance;
    else owedBy -= balance;
    available += BigInt(t.availableForPayoutCents);
    commission += BigInt(t.commissionCents);
    paidOut += BigInt(t.paidOutCents);
  }
  return {
    owedToSuppliersCents: toSafeSigned(owedTo),
    // The part of owedTo that may not be paid out yet: per supplier min(balance, awaiting) when the balance is
    // positive — the same as owedTo − Σ availableForPayout (`payoutFigures`), because a supplier with a balance ≤ 0
    // has nothing available.
    awaitingCardPaymentCents: toSafeSigned(owedTo - available),
    owedBySuppliersCents: toSafeSigned(owedBy),
    commissionCents: toSafeSigned(commission),
    paidOutCents: toSafeSigned(paidOut),
  };
}

/**
 * What the platform may pay a supplier out now (decided 03.12.2026, #200). A card sub-order books `sale` and
 * `commission` at checkout, before the buyer pays, so the balance includes money not yet collected:
 *   awaiting card payment = Σ entries of the supplier's platform sub-orders whose order is still unpaid (≥ 0; a
 *                           cancelled one sums to 0)
 *   available for payout  = balance − awaiting, never below 0
 */
export function payoutFigures(
  balanceCents: number,
  awaitingCardPaymentCents: number,
): { awaitingCardPaymentCents: number; availableForPayoutCents: number } {
  if (!Number.isSafeInteger(balanceCents))
    throw new RangeError(`balance must be an integer, got ${balanceCents}`);
  assertCents(awaitingCardPaymentCents, "awaitingCardPaymentCents");
  const available = BigInt(balanceCents) - BigInt(awaitingCardPaymentCents);
  return {
    awaitingCardPaymentCents,
    availableForPayoutCents: available > ZERO ? toSafeSigned(available) : 0,
  };
}

/** What the buyer owes the platform by card: gross of the NON-cancelled platform sub-orders only. */
export function amountDueCents(
  subOrders: readonly {
    mode: PurchaseMode;
    cancelled: boolean;
    grossCents: Cents;
  }[],
): Cents {
  let due = ZERO;
  for (const s of subOrders) {
    assertCents(s.grossCents, "grossCents");
    if (s.mode === "platform" && !s.cancelled) due += BigInt(s.grossCents);
  }
  return toSafeNumber(due);
}

export type OrderPaymentStatus =
  "unpaid" | "paid" | "refund_due" | "not_applicable";

/**
 * `orders.payment_status` (APPLIED.md §4 · D4-B1). `paidCents` = Σ receipts − Σ refunds.
 *   paid > due → refund_due · due = 0 → not_applicable · paid = due → paid · otherwise unpaid.
 * The order of the checks matters: with due = 0 and paid > 0 (everything cancelled after payment) the buyer is
 * owed a refund, so `refund_due` wins over `not_applicable`.
 */
export function paymentStatus(
  dueCents: Cents,
  paidCents: Cents,
): OrderPaymentStatus {
  assertCents(dueCents, "dueCents");
  assertCents(paidCents, "paidCents");
  if (paidCents > dueCents) return "refund_due";
  if (dueCents === 0) return "not_applicable";
  if (paidCents === dueCents) return "paid";
  return "unpaid";
}

/** What the buyer has paid for an order: Σ receipts − Σ refunds (`order_payments`). Never negative. */
export function paidCents(
  rows: readonly { type: "receipt" | "refund"; amountCents: Cents }[],
): Cents {
  let paid = ZERO;
  for (const r of rows) {
    assertCents(r.amountCents, "amountCents");
    paid +=
      r.type === "receipt" ? BigInt(r.amountCents) : -BigInt(r.amountCents);
  }
  if (paid < ZERO) throw new RangeError("refunds exceed receipts");
  return toSafeNumber(paid);
}

/**
 * What is still to pay by card (D11-B2): due − paid while the order is `unpaid`, otherwise 0 (paid, nothing due, or
 * the buyer is owed a refund).
 */
export function outstandingCents(dueCents: Cents, paid: Cents): Cents {
  if (paymentStatus(dueCents, paid) !== "unpaid") return 0;
  return toSafeNumber(BigInt(dueCents) - BigInt(paid));
}

/** The largest price a text may name: 10 digits of euros + 2 of cents fit a safe integer with room to spare. */
const MAX_PRICE_TEXT = /^\d{1,10}(?:[.,]\d{1,2})?$/;

/**
 * Euros written by a person ("489", "489,5", "489.50") → integer cents, or `null` when the text is not an amount
 * (D6-B2). Exactly 0, 1 or 2 decimals, either separator, no sign, no thousands separators, no spaces, so nothing is
 * ever rounded: "489.999" is refused, not cut. The CSV import decides whether a comma is acceptable at all (only in
 * `;` files — a comma is a cell separator in the others) before it calls this.
 */
export function parseCents(text: string): Cents | null {
  if (!MAX_PRICE_TEXT.test(text)) return null;
  const [euros = "", fraction = ""] = text.split(/[.,]/);
  return Number(euros) * 100 + Number(fraction.padEnd(2, "0"));
}

/**
 * A retail price INCLUDING VAT → the net unit price, rounded half-up to whole cents (D13-A3): only for turning a shop's
 * gross price into a catalogue price (the scraped seed). NOT order money — orders always start from the net price, so
 * the two roundings of rule 7 are unchanged.
 *
 * net = gross × 10000 / (10000 + rate). Adding VAT back (`lineAmounts`, quantity 1) gives the gross again to within one
 * cent: the net is off by at most ½ cent, × (1 + rate) ≤ ½ × 2, plus the VAT rounding's ½ cent.
 */
export function netFromGrossCents(
  grossCents: Cents,
  vatRateBps: BasisPoints,
): Cents {
  assertCents(grossCents, "grossCents");
  assertBps(vatRateBps, "vatRateBps");
  return toSafeNumber(
    roundDiv(BigInt(grossCents) * BPS, BPS + BigInt(vatRateBps)),
  );
}
