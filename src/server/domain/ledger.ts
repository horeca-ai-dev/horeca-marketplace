/**
 * Supplier ledger and platform commission (matrix: ledger.view, ledger.recordPayout / .recordAdjustment /
 * .recordCommissionPayment, commission.report, settings.update) — D11-B1. The contract (types, input schemas) is
 * `src/lib/schemas/ledger.ts`; the rules are money-rules.md §4 and decision 012 §4.
 *
 * D11-B1a: the final signatures with STUB bodies, so the screens (D11-A1, D11-A2) can be written now. Every function
 * checks the policy and validates its input; the overview answers an empty page, everything else throws "not
 * implemented". The real services arrive with D11-B1b.
 *
 * Called inside `withTx(actor)` (rules 2 and 4). Writes are append-only ledger rows (rule 9) and each one writes its
 * audit entry in the same transaction. RLS (`ledger_read`, `ledger_insert_platform`, `settings_*`) is the second line.
 */
import {
  getOwnLedgerSchema,
  getSupplierLedgerSchema,
  listSupplierBalancesSchema,
  recordAdjustmentSchema,
  recordCommissionPaymentSchema,
  recordPayoutSchema,
  setDefaultCommissionRateSchema,
  type DefaultCommissionRate,
  type GetOwnLedgerInput,
  type GetSupplierLedgerInput,
  type ListSupplierBalancesInput,
  type RecordAdjustmentInput,
  type RecordCommissionPaymentInput,
  type RecordedLedgerEntry,
  type RecordPayoutInput,
  type SetDefaultCommissionRateInput,
  type SupplierBalancesPage,
  type SupplierLedger,
} from "@/lib/schemas/ledger";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { NotFound } from "./errors";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D11-B1)`);

/**
 * The supplier owner's own ledger (D11-A1). The supplier is the actor's organization, never an input. A supplier
 * member → Forbidden (the ledger is owner-only); a buyer → NotFound; the platform has no ledger of its own → NotFound
 * (it reads a supplier's with `getSupplierLedger`).
 */
export async function getOwnLedger(
  _tx: Tx,
  actor: Actor,
  rawInput: GetOwnLedgerInput = {},
): Promise<SupplierLedger> {
  assertCan(actor, "ledger.view", { orgId: actor.orgId });
  if (actor.orgType !== "supplier") throw new NotFound();
  parseInput(getOwnLedgerSchema, rawInput);
  throw notImplemented("getOwnLedger");
}

/** One supplier's ledger for the platform (D11-A2). An unknown id, or one that is not a supplier → NotFound. */
export async function getSupplierLedger(
  _tx: Tx,
  actor: Actor,
  rawInput: GetSupplierLedgerInput,
): Promise<SupplierLedger> {
  // The area first (a buyer → NotFound, a supplier member → Forbidden), then the input, then the supplier itself:
  // a supplier owner may read only its own id; for the platform the id must be a supplier (D11-B1b).
  assertCan(actor, "ledger.view");
  const input = parseInput(getSupplierLedgerSchema, rawInput);
  assertCan(actor, "ledger.view", { orgId: input.supplierId });
  throw notImplemented("getSupplierLedger");
}

/** Every supplier with its totals and the KPIs over all of them (platform, D11-A2), by legal name. */
export async function listSupplierBalances(
  _tx: Tx,
  actor: Actor,
  rawInput: ListSupplierBalancesInput = {},
): Promise<SupplierBalancesPage> {
  assertCan(actor, "commission.report");
  const input = parseInput(listSupplierBalancesSchema, rawInput);
  return {
    kpis: {
      owedToSuppliersCents: 0,
      owedBySuppliersCents: 0,
      commissionCents: 0,
      paidOutCents: 0,
    },
    items: [],
    total: 0,
    page: input.page,
    pageSize: input.pageSize,
  };
}

/**
 * Records a payout (`payout` −amount), audited. Amount larger than the supplier's current balance → Conflict
 * `PAYOUT_EXCEEDS_BALANCE` (checked under a per-supplier lock, so two admins cannot both pass the check).
 */
export async function recordPayout(
  _tx: Tx,
  actor: Actor,
  rawInput: RecordPayoutInput,
): Promise<RecordedLedgerEntry> {
  assertCan(actor, "ledger.recordPayout");
  parseInput(recordPayoutSchema, rawInput);
  throw notImplemented("recordPayout");
}

/** Records a correction (`adjustment` ±amount, reason required), audited. */
export async function recordAdjustment(
  _tx: Tx,
  actor: Actor,
  rawInput: RecordAdjustmentInput,
): Promise<RecordedLedgerEntry> {
  assertCan(actor, "ledger.recordAdjustment");
  parseInput(recordAdjustmentSchema, rawInput);
  throw notImplemented("recordAdjustment");
}

/** Records a direct-mode supplier's commission payment (`commission_payment` +amount), audited. */
export async function recordCommissionPayment(
  _tx: Tx,
  actor: Actor,
  rawInput: RecordCommissionPaymentInput,
): Promise<RecordedLedgerEntry> {
  assertCan(actor, "ledger.recordCommissionPayment");
  parseInput(recordCommissionPaymentSchema, rawInput);
  throw notImplemented("recordCommissionPayment");
}

/** The default commission rate for D11-A2's form (platform). */
export async function getDefaultCommissionRate(
  _tx: Tx,
  actor: Actor,
): Promise<DefaultCommissionRate> {
  assertCan(actor, "commission.report");
  throw notImplemented("getDefaultCommissionRate");
}

/**
 * Sets `settings.default_commission_bps`, audited (before / after). Applies to orders placed AFTER the change: every
 * sub-order keeps the rate snapshotted at checkout (rule 7).
 */
export async function setDefaultCommissionRate(
  _tx: Tx,
  actor: Actor,
  rawInput: SetDefaultCommissionRateInput,
): Promise<DefaultCommissionRate> {
  assertCan(actor, "settings.update");
  parseInput(setDefaultCommissionRateSchema, rawInput);
  throw notImplemented("setDefaultCommissionRate");
}
