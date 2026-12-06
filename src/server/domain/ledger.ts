/**
 * Supplier ledger and platform commission (matrix: ledger.view, ledger.recordPayout / .recordAdjustment /
 * .recordCommissionPayment, commission.report, settings.update) — D11-B1. The contract (types, input schemas) is
 * `src/lib/schemas/ledger.ts`; the rules are money-rules.md §4 and decision 012 §4.
 *
 * Called inside `withTx(actor)` (rules 2 and 4). Reads: a supplier owner its own ledger, the platform every supplier's.
 * Writes are platform-only, append-only ledger rows (rule 9), each with its audit entry in the same transaction. The
 * totals are SQL sums per entry type, combined in money.ts (`ledgerTotals`, `ledgerKpis`) — no arithmetic here
 * (rule 7). RLS (`ledger_read`, `ledger_insert_platform`, `settings_*`, `audit_log_insert`) is the second line.
 *
 * Payout limit (decided 02.12.2026): a payout larger than the supplier's balance is refused. The balance is read AFTER
 * a per-supplier transaction lock (`pg_advisory_xact_lock`), so two admins paying out at the same moment cannot both
 * pass the check: the second one waits until the first commits and then sees its payout. Every ledger write takes the
 * same lock, so an adjustment cannot slip in between either. The checkout and cancellation entries do NOT take it: a
 * sub-order cancelled right after a payout still books its reversal, and the balance may then turn negative — the
 * supplier owes the platform, which the ledger allows (money-rules.md §4) and the overview shows.
 *
 * Uncollected card money (decided 03.12.2026, #200): a card sub-order books its `sale` at checkout, before the buyer
 * pays (decision 012 §4), so until it is paid (or expires, D15-B0) that money is in the balance but not collected.
 * The payout limit is therefore `availableForPayoutCents` = balance − `awaitingCardPaymentCents` (money.ts
 * `payoutFigures`), and both figures are in every totals answer for the screens.
 */
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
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
  type LedgerEntry,
  type LedgerTotals,
  type ListSupplierBalancesInput,
  type RecordAdjustmentInput,
  type RecordCommissionPaymentInput,
  type RecordedLedgerEntry,
  type RecordPayoutInput,
  type SetDefaultCommissionRateInput,
  type SupplierBalanceRow,
  type SupplierBalancesPage,
  type SupplierLedger,
  type SupplierStatus,
} from "@/lib/schemas/ledger";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import {
  ledgerEntries,
  orgProfiles,
  settings,
  subOrders,
} from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import type { Actor } from "./actor";
import { recordAudit } from "./audit";
import { Conflict, NotFound } from "./errors";
import {
  ledgerKpis,
  ledgerTotals,
  payoutFigures,
  type LedgerEntryKind,
  type SupplierLedgerTotals,
} from "./money";
import { assertCan, type Action } from "./policy";
import { parseInput } from "./validation";

const log = getLogger("ledger");

const DEFAULT_COMMISSION_KEY = "default_commission_bps";
const PAYOUT_DESCRIPTION = "Isplata";
const COMMISSION_PAYMENT_DESCRIPTION = "Uplata provizije";

type Supplier = SupplierLedger["supplier"];

/** The supplier with this organization id, or NotFound (unknown id, a buyer, the platform, or not readable). */
async function loadSupplier(tx: Tx, supplierId: string): Promise<Supplier> {
  const [row] = await tx
    .select({
      id: orgProfiles.organizationId,
      legalName: orgProfiles.legalName,
      status: orgProfiles.status,
    })
    .from(orgProfiles)
    .where(
      and(
        eq(orgProfiles.organizationId, supplierId),
        eq(orgProfiles.type, "supplier"),
      ),
    )
    .limit(1);
  if (!row) throw new NotFound();
  return { ...row, status: row.status as SupplierStatus };
}

/** One SQL sum per (supplier, entry type) — the inputs of `ledgerTotals`. Every supplier when `supplierId` is left out. */
async function sumsByType(tx: Tx, supplierId?: string) {
  const rows = await tx
    .select({
      supplierId: ledgerEntries.supplierOrgId,
      type: ledgerEntries.type,
      // bigint SUM is numeric in Postgres; cast back to bigint (text in node-postgres) and check it in money.ts.
      amountCents: sql<string>`sum(${ledgerEntries.amountCents})::bigint`,
    })
    .from(ledgerEntries)
    .where(supplierId ? eq(ledgerEntries.supplierOrgId, supplierId) : undefined)
    .groupBy(ledgerEntries.supplierOrgId, ledgerEntries.type);
  return rows.map((r) => ({
    supplierId: r.supplierId,
    type: r.type as LedgerEntryKind,
    amountCents: Number(r.amountCents),
  }));
}

/**
 * Per supplier: Σ entries of its card (platform) sub-orders whose order is still unpaid — booked at checkout, not yet
 * collected (#200). The order's status is read from the sub-order's copy (`order_payment_status`, kept by
 * `app.recompute_order`). A cancelled sub-order's entries sum to 0; a direct one never counts.
 */
async function awaitingCardPayment(
  tx: Tx,
  supplierId?: string,
): Promise<Map<string, number>> {
  const rows = await tx
    .select({
      supplierId: ledgerEntries.supplierOrgId,
      amountCents: sql<string>`sum(${ledgerEntries.amountCents})::bigint`,
    })
    .from(ledgerEntries)
    .innerJoin(subOrders, eq(subOrders.id, ledgerEntries.subOrderId))
    .where(
      and(
        eq(subOrders.mode, "platform"),
        eq(subOrders.orderPaymentStatus, "unpaid"),
        supplierId ? eq(ledgerEntries.supplierOrgId, supplierId) : undefined,
      ),
    )
    .groupBy(ledgerEntries.supplierOrgId);
  return new Map(rows.map((r) => [r.supplierId, Number(r.amountCents)]));
}

/** The ledger totals (money.ts) and the payout figures, from the SQL sums of one supplier or of all of them. */
function withPayoutFigures(
  totals: SupplierLedgerTotals,
  awaitingCents: number | undefined,
): LedgerTotals {
  return {
    ...totals,
    ...payoutFigures(totals.balanceCents, awaitingCents ?? 0),
  };
}

async function totalsOf(tx: Tx, supplierId: string): Promise<LedgerTotals> {
  const totals = ledgerTotals(await sumsByType(tx, supplierId));
  const awaiting = await awaitingCardPayment(tx, supplierId);
  return withPayoutFigures(totals, awaiting.get(supplierId));
}

const entryColumns = {
  id: ledgerEntries.id,
  type: ledgerEntries.type,
  amountCents: ledgerEntries.amountCents,
  description: ledgerEntries.description,
  reference: ledgerEntries.reference,
  subOrderId: ledgerEntries.subOrderId,
  subOrderNumber: subOrders.number,
  createdAt: ledgerEntries.createdAt,
};

function toEntry(row: {
  id: number;
  type: LedgerEntryKind;
  amountCents: number;
  description: string;
  reference: string | null;
  subOrderId: string | null;
  subOrderNumber: string | null;
  createdAt: Date;
}): LedgerEntry {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/** The supplier, its totals over ALL entries, and one page of entries (newest first). */
async function ledgerOf(
  tx: Tx,
  actor: Actor,
  supplier: Supplier,
  paging: { page: number; pageSize: number },
): Promise<SupplierLedger> {
  const where = eq(ledgerEntries.supplierOrgId, supplier.id);
  const [total] = await tx
    .select({ n: count() })
    .from(ledgerEntries)
    .where(where);
  const rows = warnIfEmptyRead(
    log,
    actor,
    "ledger.entries",
    await tx
      .select(entryColumns)
      .from(ledgerEntries)
      .leftJoin(subOrders, eq(subOrders.id, ledgerEntries.subOrderId))
      .where(where)
      .orderBy(desc(ledgerEntries.createdAt), desc(ledgerEntries.id))
      .limit(paging.pageSize)
      .offset((paging.page - 1) * paging.pageSize),
  );
  return {
    supplier,
    totals: await totalsOf(tx, supplier.id),
    entries: rows.map(toEntry),
    total: total?.n ?? 0,
    page: paging.page,
    pageSize: paging.pageSize,
  };
}

/**
 * The supplier owner's own ledger (D11-A1). The supplier is the actor's organization, never an input. A supplier
 * member → Forbidden (the ledger is owner-only); a buyer → NotFound; the platform has no ledger of its own → NotFound
 * (it reads a supplier's with `getSupplierLedger`).
 */
export async function getOwnLedger(
  tx: Tx,
  actor: Actor,
  rawInput: GetOwnLedgerInput = {},
): Promise<SupplierLedger> {
  assertCan(actor, "ledger.view", { orgId: actor.orgId });
  if (actor.orgType !== "supplier") throw new NotFound();
  const input = parseInput(getOwnLedgerSchema, rawInput);
  return ledgerOf(tx, actor, await loadSupplier(tx, actor.orgId), input);
}

/** One supplier's ledger for the platform (D11-A2). An unknown id, or one that is not a supplier → NotFound. */
export async function getSupplierLedger(
  tx: Tx,
  actor: Actor,
  rawInput: GetSupplierLedgerInput,
): Promise<SupplierLedger> {
  // The area first (a buyer → NotFound, a supplier member → Forbidden), then the input, then the supplier itself:
  // a supplier owner may read only its own id; for the platform the id must be a supplier.
  assertCan(actor, "ledger.view");
  const input = parseInput(getSupplierLedgerSchema, rawInput);
  assertCan(actor, "ledger.view", { orgId: input.supplierId });
  return ledgerOf(tx, actor, await loadSupplier(tx, input.supplierId), input);
}

/**
 * Every supplier with its totals and the KPIs over all of them (platform, D11-A2), by legal name. Suppliers are few
 * (tens), so every supplier's totals are computed and the page is cut here; the KPIs need all of them anyway.
 */
export async function listSupplierBalances(
  tx: Tx,
  actor: Actor,
  rawInput: ListSupplierBalancesInput = {},
): Promise<SupplierBalancesPage> {
  assertCan(actor, "commission.report");
  const input = parseInput(listSupplierBalancesSchema, rawInput);
  const suppliers = warnIfEmptyRead(
    log,
    actor,
    "ledger.suppliers",
    await tx
      .select({
        supplierId: orgProfiles.organizationId,
        legalName: orgProfiles.legalName,
        status: orgProfiles.status,
      })
      .from(orgProfiles)
      .where(eq(orgProfiles.type, "supplier"))
      .orderBy(asc(orgProfiles.legalName), asc(orgProfiles.organizationId)),
  );
  const sums = await sumsByType(tx);
  const awaiting = await awaitingCardPayment(tx);
  const rows: SupplierBalanceRow[] = suppliers.map((s) => ({
    supplierId: s.supplierId,
    legalName: s.legalName,
    status: s.status as SupplierStatus,
    ...withPayoutFigures(
      ledgerTotals(sums.filter((sum) => sum.supplierId === s.supplierId)),
      awaiting.get(s.supplierId),
    ),
  }));
  const from = (input.page - 1) * input.pageSize;
  return {
    kpis: ledgerKpis(rows),
    items: rows.slice(from, from + input.pageSize),
    total: rows.length,
    page: input.page,
    pageSize: input.pageSize,
  };
}

/** Serialises every platform ledger write of one supplier until the transaction ends (see the header). */
async function lockSupplierLedger(tx: Tx, supplierId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`ledger:${supplierId}`}))`,
  );
}

/** Inserts one platform entry + its audit row, and answers the entry with the new balance. */
async function insertPlatformEntry(
  tx: Tx,
  actor: Actor,
  action: Action,
  entry: {
    supplierId: string;
    type: "payout" | "adjustment" | "commission_payment";
    amountCents: number;
    description: string;
    reference: string | null;
  },
): Promise<RecordedLedgerEntry> {
  const [row] = await tx
    .insert(ledgerEntries)
    .values({
      supplierOrgId: entry.supplierId,
      subOrderId: null,
      type: entry.type,
      amountCents: entry.amountCents,
      description: entry.description,
      reference: entry.reference,
      createdByUserId: actor.userId,
    })
    .returning({
      id: ledgerEntries.id,
      type: ledgerEntries.type,
      amountCents: ledgerEntries.amountCents,
      description: ledgerEntries.description,
      reference: ledgerEntries.reference,
      subOrderId: ledgerEntries.subOrderId,
      createdAt: ledgerEntries.createdAt,
    });
  await recordAudit(tx, actor, {
    action,
    entityType: "ledger_entry",
    entityId: String(row!.id),
    after: {
      supplierId: entry.supplierId,
      type: entry.type,
      amountCents: entry.amountCents,
      reference: entry.reference,
      description: entry.description,
    },
  });
  const totals = await totalsOf(tx, entry.supplierId);
  return {
    entry: toEntry({ ...row!, subOrderNumber: null }),
    balanceCents: totals.balanceCents,
  };
}

/**
 * Records a payout (`payout` −amount), audited. Amount larger than what may be paid out now (the balance less the
 * part still awaiting card payment, #200) → Conflict `PAYOUT_EXCEEDS_BALANCE` (checked under a per-supplier lock, so
 * two admins cannot both pass the check).
 */
export async function recordPayout(
  tx: Tx,
  actor: Actor,
  rawInput: RecordPayoutInput,
): Promise<RecordedLedgerEntry> {
  assertCan(actor, "ledger.recordPayout");
  const input = parseInput(recordPayoutSchema, rawInput);
  const supplier = await loadSupplier(tx, input.supplierId);
  await lockSupplierLedger(tx, supplier.id);
  const { availableForPayoutCents } = await totalsOf(tx, supplier.id);
  if (input.amountCents > availableForPayoutCents) {
    throw new Conflict(
      "The payout is larger than what may be paid out now (the balance less the orders still awaiting card payment). Reload the page and check the amount.",
      { reason: "PAYOUT_EXCEEDS_BALANCE" },
    );
  }
  return insertPlatformEntry(tx, actor, "ledger.recordPayout", {
    supplierId: supplier.id,
    type: "payout",
    amountCents: -input.amountCents,
    description: input.description ?? PAYOUT_DESCRIPTION,
    reference: input.reference ?? null,
  });
}

/** Records a correction (`adjustment` ±amount, reason required), audited. */
export async function recordAdjustment(
  tx: Tx,
  actor: Actor,
  rawInput: RecordAdjustmentInput,
): Promise<RecordedLedgerEntry> {
  assertCan(actor, "ledger.recordAdjustment");
  const input = parseInput(recordAdjustmentSchema, rawInput);
  const supplier = await loadSupplier(tx, input.supplierId);
  await lockSupplierLedger(tx, supplier.id);
  return insertPlatformEntry(tx, actor, "ledger.recordAdjustment", {
    supplierId: supplier.id,
    type: "adjustment",
    amountCents: input.amountCents,
    description: input.description,
    reference: null,
  });
}

/**
 * Records a direct-mode supplier's commission payment (`commission_payment` +amount), audited. Amount larger than
 * what the supplier owes (−balance; nothing when the balance is not negative) → Conflict
 * `COMMISSION_PAYMENT_EXCEEDS_DEBT`, checked under the same per-supplier lock as a payout (issue #256).
 */
export async function recordCommissionPayment(
  tx: Tx,
  actor: Actor,
  rawInput: RecordCommissionPaymentInput,
): Promise<RecordedLedgerEntry> {
  assertCan(actor, "ledger.recordCommissionPayment");
  const input = parseInput(recordCommissionPaymentSchema, rawInput);
  const supplier = await loadSupplier(tx, input.supplierId);
  await lockSupplierLedger(tx, supplier.id);
  const { balanceCents } = await totalsOf(tx, supplier.id);
  if (input.amountCents > Math.max(0, -balanceCents)) {
    throw new Conflict(
      "The commission payment is larger than what the supplier owes. Reload the page and check the amount.",
      { reason: "COMMISSION_PAYMENT_EXCEEDS_DEBT" },
    );
  }
  return insertPlatformEntry(tx, actor, "ledger.recordCommissionPayment", {
    supplierId: supplier.id,
    type: "commission_payment",
    amountCents: input.amountCents,
    description: input.description ?? COMMISSION_PAYMENT_DESCRIPTION,
    reference: input.reference ?? null,
  });
}

/** `settings.default_commission_bps` as a whole number of basis points; the seed always writes it. */
async function readDefaultRate(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, DEFAULT_COMMISSION_KEY))
    .limit(1);
  const value = row?.value;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 10_000
  ) {
    throw new Error(
      `settings.${DEFAULT_COMMISSION_KEY} is missing or invalid (run the seed)`,
    );
  }
  return value;
}

/** The default commission rate for D11-A2's form (platform). */
export async function getDefaultCommissionRate(
  tx: Tx,
  actor: Actor,
): Promise<DefaultCommissionRate> {
  assertCan(actor, "commission.report");
  return { rateBps: await readDefaultRate(tx) };
}

/**
 * Sets `settings.default_commission_bps`, audited (before / after). Applies to orders placed AFTER the change: every
 * sub-order keeps the rate snapshotted at checkout (rule 7). Setting the same rate again writes nothing.
 */
export async function setDefaultCommissionRate(
  tx: Tx,
  actor: Actor,
  rawInput: SetDefaultCommissionRateInput,
): Promise<DefaultCommissionRate> {
  assertCan(actor, "settings.update");
  const input = parseInput(setDefaultCommissionRateSchema, rawInput);
  const before = await readDefaultRate(tx);
  if (before === input.rateBps) return { rateBps: before };
  await tx
    .update(settings)
    .set({
      value: input.rateBps,
      updatedByUserId: actor.userId,
      updatedAt: sql`now()`,
    })
    .where(eq(settings.key, DEFAULT_COMMISSION_KEY));
  await recordAudit(tx, actor, {
    action: "settings.update",
    entityType: "setting",
    entityId: DEFAULT_COMMISSION_KEY,
    before: { rateBps: before },
    after: { rateBps: input.rateBps },
  });
  return { rateBps: input.rateBps };
}
