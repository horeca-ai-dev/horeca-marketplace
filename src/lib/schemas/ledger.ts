/**
 * Supplier ledger and platform commission — the contract between the screens (D11-A1 the supplier's ledger, D11-A2 the
 * admin's commission & ledgers screen) and the ledger services (D11-B1, `src/server/domain/ledger.ts`). Written first
 * (D11-B1a) so the screens can be built while the services are written.
 *
 * Who does what (permission-matrix.md: ledger.view, ledger.record*, commission.report, settings.update):
 *   - a supplier OWNER reads its own ledger (a supplier member: 403); the supplier always comes from the actor;
 *   - the platform reads every supplier's ledger and the per-supplier overview, records payouts, adjustments and
 *     commission payments (each audited) and sets the default commission rate (audited).
 *
 * Sign (money-rules.md §4): **+ = the platform owes the supplier more.** Balance = Σ entries and MAY be negative (a
 * direct-mode supplier owes its commission). The input amounts of a payout and a commission payment are POSITIVE; the
 * service stores the payout as −amount. An adjustment carries its own sign.
 *
 * Amounts in cents (rule 7); dates are ISO 8601 strings. Shared by UI and server (rule 13). Unknown keys are rejected.
 */
import { z } from "zod";

/** `ledger_entry_type` (money-rules.md §4, decision 012 §4). */
export const LEDGER_ENTRY_TYPES = [
  "sale",
  "commission",
  "sale_reversal",
  "commission_reversal",
  "payout",
  "adjustment",
  "commission_payment",
] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

/** `org_status` of a supplier, as the overview shows it. */
export type SupplierStatus = "pending" | "approved" | "rejected" | "suspended";

/** The largest single amount the admin may record: 1,000,000.00 EUR. */
export const MAX_LEDGER_AMOUNT_CENTS = 100_000_000;

const page = z.number().int().min(1).default(1);
const pageSize = z.number().int().min(1).max(100).default(25);
/** An organization id (Better Auth: 32 characters); its existence and type are the service's check (404). */
const supplierId = z.string().min(1).max(64);
const positiveAmount = z.number().int().min(1).max(MAX_LEDGER_AMOUNT_CENTS);
/** Bank statement / payout reference. */
const reference = z.string().trim().min(1).max(100).optional();
const note = z.string().trim().min(1).max(500);

/** The supplier owner's own ledger, newest entries first. */
export const getOwnLedgerSchema = z.strictObject({ page, pageSize });

/** One supplier's ledger for the platform, newest entries first. */
export const getSupplierLedgerSchema = z.strictObject({
  supplierId,
  page,
  pageSize,
});

/** Every supplier with its totals (the platform), by legal name. */
export const listSupplierBalancesSchema = z.strictObject({ page, pageSize });

/**
 * A payout to the supplier (no real money): stored as `payout` −amount. Refused with 409 `PAYOUT_EXCEEDS_BALANCE`
 * when the amount is larger than the supplier's balance at that moment (decided 02.12.2026) less the part still
 * awaiting card payment (`availableForPayoutCents`, decided 03.12.2026, #200).
 */
export const recordPayoutSchema = z.strictObject({
  supplierId,
  amountCents: positiveAmount,
  reference,
  /** Optional note; without one the entry is described as "Isplata". */
  description: note.optional(),
});

/** A correction (`adjustment`), either sign, never 0; the reason is required. */
export const recordAdjustmentSchema = z.strictObject({
  supplierId,
  amountCents: z
    .number()
    .int()
    .min(-MAX_LEDGER_AMOUNT_CENTS)
    .max(MAX_LEDGER_AMOUNT_CENTS)
    .refine((cents) => cents !== 0, { message: "Amount must not be 0." }),
  description: note,
});

/**
 * A direct-mode supplier paid (part of) its commission: stored as `commission_payment` +amount. Refused with 409
 * `COMMISSION_PAYMENT_EXCEEDS_DEBT` when the amount is larger than what the supplier owes at that moment (−balance).
 */
export const recordCommissionPaymentSchema = z.strictObject({
  supplierId,
  amountCents: positiveAmount,
  reference,
  /** Optional note; without one the entry is described as "Uplata provizije". */
  description: note.optional(),
});

/** The default commission rate (`settings.default_commission_bps`); a supplier's override is not touched. */
export const setDefaultCommissionRateSchema = z.strictObject({
  rateBps: z.number().int().min(0).max(10_000),
});

export type GetOwnLedgerInput = z.input<typeof getOwnLedgerSchema>;
export type GetSupplierLedgerInput = z.input<typeof getSupplierLedgerSchema>;
export type ListSupplierBalancesInput = z.input<
  typeof listSupplierBalancesSchema
>;
export type RecordPayoutInput = z.input<typeof recordPayoutSchema>;
export type RecordAdjustmentInput = z.input<typeof recordAdjustmentSchema>;
export type RecordCommissionPaymentInput = z.input<
  typeof recordCommissionPaymentSchema
>;
export type SetDefaultCommissionRateInput = z.input<
  typeof setDefaultCommissionRateSchema
>;

// ───────────────────────── results ─────────────────────────

/** One ledger entry as stored (append-only). */
export type LedgerEntry = {
  id: number;
  type: LedgerEntryType;
  /** Signed: + = the platform owes the supplier more. */
  amountCents: number;
  /** As stored, Montenegrin ("Prodaja ORD-2026-000123-1", "Isplata", the admin's note…). */
  description: string;
  reference: string | null;
  /** Set for sale / commission and their reversals, null for the platform's entries. */
  subOrderId: string | null;
  subOrderNumber: string | null;
  createdAt: string;
};

/** One supplier's totals, all from its entries (money-rules.md §4). */
export type LedgerTotals = {
  /** Σ every entry. May be negative: the supplier owes the platform. */
  balanceCents: number;
  /** Platform commission = −Σ (commission + commission_reversal) = Σ commission of non-cancelled sub-orders; ≥ 0. */
  commissionCents: number;
  /** Paid out to the supplier = −Σ payout; ≥ 0. */
  paidOutCents: number;
  /** Commission the supplier paid (direct mode) = Σ commission_payment; ≥ 0. */
  commissionPaidCents: number;
  /**
   * The part of the balance not yet collected: Σ entries of the supplier's card (platform) sub-orders whose order is
   * still unpaid; ≥ 0 (decided 03.12.2026, #200). Show it next to the balance ("čeka plaćanje karticom").
   */
  awaitingCardPaymentCents: number;
  /** What a payout may be at most = balance − awaitingCardPaymentCents, never below 0 (`recordPayout`'s limit). */
  availableForPayoutCents: number;
};

/** A supplier's ledger page (D11-A1 for the owner, the admin's drill-down in D11-A2). */
export type SupplierLedger = {
  supplier: { id: string; legalName: string; status: SupplierStatus };
  /** Over ALL entries, not only this page's. */
  totals: LedgerTotals;
  /** Newest first. */
  entries: LedgerEntry[];
  total: number;
  page: number;
  pageSize: number;
};

/** A row of the admin's per-supplier overview; a supplier without entries has all totals 0. */
export type SupplierBalanceRow = {
  supplierId: string;
  legalName: string;
  status: SupplierStatus;
} & LedgerTotals;

/** The admin's overview (D11-A2): KPIs over ALL suppliers, then one page of rows by legal name. */
export type SupplierBalancesPage = {
  kpis: {
    /** Σ of the positive balances: what the platform owes the suppliers. */
    owedToSuppliersCents: number;
    /**
     * The part of `owedToSuppliersCents` still awaiting card payment (orders not paid yet), so not payable now;
     * = owedToSuppliersCents − Σ availableForPayoutCents. Shown next to it, never subtracted from it (decided
     * 05.12.2026): the figure stays equal to the sum of the table's positive balances.
     */
    awaitingCardPaymentCents: number;
    /** Σ of the negative balances, as a positive number: what suppliers owe the platform. */
    owedBySuppliersCents: number;
    /** Σ commissionCents of every supplier. */
    commissionCents: number;
    /** Σ paidOutCents of every supplier. */
    paidOutCents: number;
  };
  items: SupplierBalanceRow[];
  total: number;
  page: number;
  pageSize: number;
};

/** What a record* service answers: the new entry and the supplier's balance after it. */
export type RecordedLedgerEntry = {
  entry: LedgerEntry;
  balanceCents: number;
};

/** The default commission rate (D11-A2's form). */
export type DefaultCommissionRate = { rateBps: number };
