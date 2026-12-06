/**
 * The ledger services (D11-B1) against a real Postgres with RLS on: who reads which ledger, the totals against the
 * sub-orders, the three platform entries with their signs and audit rows, the payout limit and its lock, the default
 * commission rate.
 *
 * The order and its checkout / cancellation entries are inserted directly as the owner (checkout and cancellation are
 * tested elsewhere): a ledger test needs exact amounts.
 *
 *   Alfa  (platform) S1 net 10000 · gross 12100 · commission 800       → sale +12100, commission −800 (order PAID)
 *                    S2 cancelled · gross 6050 · commission 400        → sale, commission and both reversals (sum 0)
 *   Beta  (direct)   S3 net 5000 · commission 400                      → commission −400 (Beta owes the platform)
 *   Gama  no entries (the payout race starts from an adjustment)
 *   Delta (platform) S4 like S1, but its order is UNPAID               → 11300 awaiting card payment (#200)
 *   Eps   (direct)   S5 in Delta's unpaid order · commission 400        → never awaiting: direct is not card money
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { BuyerSnapshot, DeliverySnapshot } from "@/lib/schemas/proforma";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, Forbidden, NotFound } from "@/server/domain/errors";
import {
  getDefaultCommissionRate,
  getOwnLedger,
  getSupplierLedger,
  listSupplierBalances,
  recordAdjustment,
  recordCommissionPayment,
  recordPayout,
  setDefaultCommissionRate,
} from "@/server/domain/ledger";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orgProfiles, orders, subOrders, ledgerEntries, auditLog, settings } =
  schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_lgB_${run}`;
const alfa = `t_lgAlfa_${run}`;
const beta = `t_lgBeta_${run}`;
const gama = `t_lgGama_${run}`;
const delta = `t_lgDelta_${run}`;
const eps = `t_lgEps_${run}`;
const suppliers = [alfa, beta, gama, delta, eps];
const orgIds = [buyer, ...suppliers];
const NAMES: Record<string, string> = {
  [buyer]: `Hotel Ledger ${run}`,
  [alfa]: `Ledger Alfa ${run}`,
  [beta]: `Ledger Beta ${run}`,
  [gama]: `Ledger Gama ${run}`,
  [delta]: `Ledger Delta ${run}`,
  [eps]: `Ledger Epsilon ${run}`,
};

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const buyerOwner = actor(buyer, "buyer");
const alfaOwner = actor(alfa, "supplier");
const alfaMember = actor(alfa, "supplier", "member");
const betaOwner = actor(beta, "supplier");
const platform = actor(`t_lgP_${run}`, "platform");
const people = [buyerOwner, alfaOwner, alfaMember, betaOwner, platform];
const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

const snapshot: BuyerSnapshot = {
  legal_name: NAMES[buyer]!,
  tax_id: "02000001",
  vat_number: null,
  address_line: "Ulica 1",
  city: "Podgorica",
  postal_code: "81000",
  country: "ME",
};
const delivery: DeliverySnapshot = {
  label: "Kuhinja",
  address_line: "Obala 2",
  city: "Budva",
  postal_code: "85310",
  country: "ME",
  contact_name: null,
  contact_phone: null,
};

// One sub-order per supplier and order (sub_orders_order_supplier_uq): Alfa's cancelled S2 is a second order.
const orderId = randomUUID();
const orderNumber = `ORD-2026-L${run}`;
const order2Id = randomUUID();
const order2Number = `ORD-2026-M${run}`;
const order3Id = randomUUID();
const order3Number = `ORD-2026-N${run}`;
const orderIds = [orderId, order2Id, order3Id];
const s1 = randomUUID();
const s2 = randomUUID();
const s3 = randomUUID();
const s4 = randomUUID();
const s5 = randomUUID();

/** The balance of a supplier straight from the table (owner, no RLS): the reference for every check below. */
async function sumOf(supplierId: string): Promise<number> {
  const res = await owner.execute<{ s: string }>(
    sql`select coalesce(sum(amount_cents), 0)::bigint as s from ledger_entries where supplier_org_id = ${supplierId}`,
  );
  return Number(res.rows[0]!.s);
}

async function auditOf(entityId: string) {
  return owner
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "ledger_entry"),
        eq(auditLog.entityId, entityId),
      ),
    );
}

async function waitingAdvisoryLocks(): Promise<number> {
  const res = await owner.execute<{ n: number }>(
    sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
  );
  return res.rows[0]!.n;
}

beforeAll(async () => {
  const now = new Date();
  await owner.transaction((tx) => seedSettings(tx)); // default_commission_bps; idempotent
  await owner.insert(schema.user).values(
    people.map((p) => ({
      id: p.userId,
      name: p.userId,
      email: `${p.userId.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(
      orgIds.map((org) => ({ id: org, name: org, slug: org, createdAt: now })),
    );
  await owner.insert(orgProfiles).values(
    orgIds.map((org) => ({
      organizationId: org,
      type: org === buyer ? ("buyer" as const) : ("supplier" as const),
      status: "approved" as const,
      legalName: NAMES[org]!,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${org.toLowerCase()}@example.test`,
    })),
  );
  const order = (
    id: string,
    number: string,
    netCents: number,
    paymentStatus: "paid" | "unpaid" | "not_applicable",
  ) => ({
    id,
    number,
    buyerOrgId: buyer,
    placedByUserId: buyerOwner.userId,
    idempotencyKey: randomUUID(),
    requestHash: "test",
    buyerSnapshot: snapshot,
    deliverySnapshot: delivery,
    netCents,
    vatCents: (netCents * 21) / 100,
    grossCents: netCents + (netCents * 21) / 100,
    status:
      paymentStatus === "not_applicable"
        ? ("cancelled" as const)
        : ("in_progress" as const),
    paymentStatus,
  });
  await owner
    .insert(orders)
    .values([
      order(orderId, orderNumber, 15_000, "paid"),
      order(order2Id, order2Number, 5_000, "not_applicable"),
      order(order3Id, order3Number, 15_000, "unpaid"),
    ]);
  const sub = (
    id: string,
    inOrder: string,
    number: string,
    supplier: string,
    mode: "direct" | "platform",
    netCents: number,
    commissionCents: number,
    cancelled = false,
  ) => ({
    id,
    orderId: inOrder,
    number,
    buyerOrgId: buyer,
    supplierOrgId: supplier,
    mode,
    status: cancelled ? ("cancelled" as const) : ("pending" as const),
    cancelReason: cancelled ? "Test" : null,
    // The order's status, copied (app.recompute_order). S2 keeps "unpaid": a cancelled sub-order sums to 0 anyway.
    orderPaymentStatus:
      inOrder === orderId ? ("paid" as const) : ("unpaid" as const),
    buyerSnapshot: snapshot,
    deliverySnapshot: delivery,
    netCents,
    vatCents: (netCents * 21) / 100,
    grossCents: netCents + (netCents * 21) / 100,
    commissionBps: 800,
    commissionCents,
  });
  await owner
    .insert(subOrders)
    .values([
      sub(s1, orderId, `${orderNumber}-1`, alfa, "platform", 10_000, 800),
      sub(s3, orderId, `${orderNumber}-2`, beta, "direct", 5_000, 400),
      sub(
        s2,
        order2Id,
        `${order2Number}-1`,
        alfa,
        "platform",
        5_000,
        400,
        true,
      ),
      sub(s4, order3Id, `${order3Number}-1`, delta, "platform", 10_000, 800),
      sub(s5, order3Id, `${order3Number}-2`, eps, "direct", 5_000, 400),
    ]);
  const entry = (
    supplierOrgId: string,
    subOrderId: string,
    type: "sale" | "commission" | "sale_reversal" | "commission_reversal",
    amountCents: number,
  ) => ({
    supplierOrgId,
    subOrderId,
    type,
    amountCents,
    description: type,
    createdByUserId: buyerOwner.userId,
  });
  // ONE statement, like the checkout: every row gets the same created_at (now() is the transaction's time), so
  // "newest first" must fall back to the id — the order of this list.
  await owner
    .insert(ledgerEntries)
    .values([
      entry(alfa, s1, "sale", 12_100),
      entry(alfa, s1, "commission", -800),
      entry(alfa, s2, "sale", 6_050),
      entry(alfa, s2, "commission", -400),
      entry(alfa, s2, "sale_reversal", -6_050),
      entry(alfa, s2, "commission_reversal", 400),
      entry(beta, s3, "commission", -400),
      entry(delta, s4, "sale", 12_100),
      entry(delta, s4, "commission", -800),
      entry(eps, s5, "commission", -400),
    ]);
});

afterAll(async () => {
  try {
    await owner.delete(auditLog).where(
      inArray(
        auditLog.actorUserId,
        people.map((p) => p.userId),
      ),
    );
    await owner
      .delete(ledgerEntries)
      .where(inArray(ledgerEntries.supplierOrgId, suppliers));
    await owner.delete(subOrders).where(inArray(subOrders.orderId, orderIds));
    await owner.delete(orders).where(inArray(orders.id, orderIds));
    await owner
      .delete(orgProfiles)
      .where(inArray(orgProfiles.organizationId, orgIds));
    await owner
      .delete(schema.organization)
      .where(inArray(schema.organization.id, orgIds));
    await owner.execute(
      sql`update settings set value = '800'::jsonb, updated_by_user_id = null where key = 'default_commission_bps'`,
    );
    await owner.delete(schema.user).where(
      inArray(
        schema.user.id,
        people.map((p) => p.userId),
      ),
    );
  } finally {
    await ownerPool.end();
    await closeDb();
  }
});

describe("reading a ledger", () => {
  it("the supplier owner reads its own: totals over every entry, entries newest first with the sub-order number", async () => {
    const ledger = await as(alfaOwner, (tx) => getOwnLedger(tx, alfaOwner));
    expect(ledger.supplier).toEqual({
      id: alfa,
      legalName: NAMES[alfa],
      status: "approved",
    });
    expect(ledger.totals).toEqual({
      balanceCents: 11_300,
      commissionCents: 800,
      paidOutCents: 0,
      commissionPaidCents: 0,
      // S1's order is paid; the cancelled S2 sums to 0 although its copy still says unpaid.
      awaitingCardPaymentCents: 0,
      availableForPayoutCents: 11_300,
    });
    expect(ledger.totals.balanceCents).toBe(await sumOf(alfa));
    expect(ledger.total).toBe(6);
    expect(ledger.entries.map((e) => [e.type, e.amountCents])).toEqual([
      ["commission_reversal", 400],
      ["sale_reversal", -6_050],
      ["commission", -400],
      ["sale", 6_050],
      ["commission", -800],
      ["sale", 12_100],
    ]);
    expect(ledger.entries[0]!.subOrderNumber).toBe(`${order2Number}-1`);
    expect(ledger.entries[5]!.subOrderNumber).toBe(`${orderNumber}-1`);
  });

  it("totals do not depend on the page; the page is cut from the newest", async () => {
    const page2 = await as(alfaOwner, (tx) =>
      getOwnLedger(tx, alfaOwner, { page: 2, pageSize: 4 }),
    );
    expect(page2.totals.balanceCents).toBe(11_300);
    expect(page2.total).toBe(6);
    expect(page2.entries.map((e) => e.type)).toEqual(["commission", "sale"]);
  });

  it("commission = Σ commission of the supplier's NON-cancelled sub-orders (money-rules.md §4)", async () => {
    const res = await owner.execute<{ c: string }>(
      sql`select coalesce(sum(commission_cents), 0)::bigint as c from sub_orders where supplier_org_id = ${alfa} and status <> 'cancelled'`,
    );
    const ledger = await as(platform, (tx) =>
      getSupplierLedger(tx, platform, { supplierId: alfa }),
    );
    expect(ledger.totals.commissionCents).toBe(Number(res.rows[0]!.c));
  });

  it("a direct-mode supplier's balance is negative: it owes its commission", async () => {
    const ledger = await as(betaOwner, (tx) => getOwnLedger(tx, betaOwner));
    expect(ledger.totals).toEqual({
      balanceCents: -400,
      commissionCents: 400,
      paidOutCents: 0,
      commissionPaidCents: 0,
      awaitingCardPaymentCents: 0,
      availableForPayoutCents: 0,
    });
  });

  it("a supplier member gets Forbidden; another supplier's id NotFound; the platform reads any supplier", async () => {
    await expect(
      as(alfaMember, (tx) => getOwnLedger(tx, alfaMember)),
    ).rejects.toBeInstanceOf(Forbidden);
    await expect(
      as(betaOwner, (tx) =>
        getSupplierLedger(tx, betaOwner, { supplierId: alfa }),
      ),
    ).rejects.toBeInstanceOf(NotFound);
    const own = await as(betaOwner, (tx) =>
      getSupplierLedger(tx, betaOwner, { supplierId: beta }),
    );
    expect(own.totals.balanceCents).toBe(-400);
    const forPlatform = await as(platform, (tx) =>
      getSupplierLedger(tx, platform, { supplierId: alfa }),
    );
    expect(forPlatform.totals.balanceCents).toBe(11_300);
    expect(forPlatform.entries).toHaveLength(6);
  });

  it("the platform gets NotFound for a buyer's id and for an unknown id", async () => {
    for (const supplierId of [buyer, `t_lgNone_${run}`]) {
      await expect(
        as(platform, (tx) => getSupplierLedger(tx, platform, { supplierId })),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });
});

describe("the per-supplier overview", () => {
  it("lists every supplier (also one without entries) and KPIs over all of them", async () => {
    const page = await as(platform, (tx) =>
      listSupplierBalances(tx, platform, { pageSize: 100 }),
    );
    const row = (id: string) => page.items.find((r) => r.supplierId === id);
    expect(row(alfa)).toMatchObject({
      legalName: NAMES[alfa],
      balanceCents: 11_300,
      commissionCents: 800,
    });
    expect(row(beta)).toMatchObject({ balanceCents: -400 });
    expect(row(gama)).toEqual({
      supplierId: gama,
      legalName: NAMES[gama],
      status: "approved",
      balanceCents: 0,
      commissionCents: 0,
      paidOutCents: 0,
      commissionPaidCents: 0,
      awaitingCardPaymentCents: 0,
      availableForPayoutCents: 0,
    });
    expect(row(delta)).toMatchObject({
      balanceCents: 11_300,
      awaitingCardPaymentCents: 11_300,
      availableForPayoutCents: 0,
    });
    expect(row(buyer)).toBeUndefined();
    const ours = page.items
      .map((r) => r.supplierId)
      .filter((id) => suppliers.includes(id));
    expect(ours).toEqual([alfa, beta, delta, eps, gama]); // by legal name

    // KPIs against the table itself (every supplier in the database, not only ours).
    const res = await owner.execute<{
      owed_to: string;
      awaiting: string;
      owed_by: string;
      commission: string;
      n: number;
    }>(sql`
      with b as (
        select p.organization_id, coalesce(sum(l.amount_cents), 0) as balance,
               coalesce(-sum(l.amount_cents) filter (where l.type in ('commission', 'commission_reversal')), 0) as commission
        from org_profiles p left join ledger_entries l on l.supplier_org_id = p.organization_id
        where p.type = 'supplier' group by p.organization_id),
      a as (
        select l.supplier_org_id, sum(l.amount_cents) as awaiting
        from ledger_entries l join sub_orders s on s.id = l.sub_order_id
        where s.mode = 'platform' and s.order_payment_status = 'unpaid' group by l.supplier_org_id)
      select coalesce(sum(balance) filter (where balance > 0), 0)::bigint as owed_to,
             coalesce(sum(least(balance, coalesce(a.awaiting, 0))) filter (where balance > 0), 0)::bigint as awaiting,
             coalesce(-sum(balance) filter (where balance < 0), 0)::bigint as owed_by,
             coalesce(sum(commission), 0)::bigint as commission, count(*)::int as n
      from b left join a on a.supplier_org_id = b.organization_id`);
    const kpi = res.rows[0]!;
    expect(page.kpis.owedToSuppliersCents).toBe(Number(kpi.owed_to));
    // Delta's whole 11 300 still awaits the card payment.
    expect(page.kpis.awaitingCardPaymentCents).toBeGreaterThanOrEqual(11_300);
    expect(page.kpis.awaitingCardPaymentCents).toBe(Number(kpi.awaiting));
    expect(page.kpis.owedBySuppliersCents).toBe(Number(kpi.owed_by));
    expect(page.kpis.commissionCents).toBe(Number(kpi.commission));
    expect(page.total).toBe(kpi.n);
  });

  it("is for the platform only", async () => {
    for (const a of [alfaOwner, buyerOwner]) {
      await expect(
        as(a, (tx) => listSupplierBalances(tx, a)),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });
});

describe("recording payouts, adjustments and commission payments", () => {
  it("a payout is stored as −amount with a reference, audited, and answers the new balance", async () => {
    const { entry, balanceCents } = await as(platform, (tx) =>
      recordPayout(tx, platform, {
        supplierId: alfa,
        amountCents: 5_000,
        reference: "IZV-1",
      }),
    );
    expect(entry).toMatchObject({
      type: "payout",
      amountCents: -5_000,
      description: "Isplata",
      reference: "IZV-1",
      subOrderId: null,
      subOrderNumber: null,
    });
    expect(balanceCents).toBe(6_300);
    expect(await sumOf(alfa)).toBe(6_300);
    const [audit] = await auditOf(String(entry.id));
    expect(audit).toMatchObject({
      action: "ledger.recordPayout",
      actorUserId: platform.userId,
      actorOrgType: "platform",
      after: {
        supplierId: alfa,
        type: "payout",
        amountCents: -5_000,
        reference: "IZV-1",
      },
    });
    const ledger = await as(alfaOwner, (tx) => getOwnLedger(tx, alfaOwner));
    expect(ledger.totals.paidOutCents).toBe(5_000);
  });

  it("a payout above the balance is refused with 409 and writes nothing; exactly the balance is allowed", async () => {
    const before = await sumOf(alfa);
    const error = await as(platform, (tx) =>
      recordPayout(tx, platform, { supplierId: alfa, amountCents: before + 1 }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("PAYOUT_EXCEEDS_BALANCE");
    expect(await sumOf(alfa)).toBe(before);

    const { balanceCents } = await as(platform, (tx) =>
      recordPayout(tx, platform, { supplierId: alfa, amountCents: before }),
    );
    expect(balanceCents).toBe(0);
  });

  it("a supplier with a negative balance cannot be paid out at all", async () => {
    await expect(
      as(platform, (tx) =>
        recordPayout(tx, platform, { supplierId: beta, amountCents: 1 }),
      ),
    ).rejects.toMatchObject({ reason: "PAYOUT_EXCEEDS_BALANCE" });
  });

  it("a commission payment above what the supplier owes is refused with 409 and writes nothing", async () => {
    expect(await sumOf(beta)).toBe(-400);
    const error = await as(platform, (tx) =>
      recordCommissionPayment(tx, platform, {
        supplierId: beta,
        amountCents: 401,
      }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("COMMISSION_PAYMENT_EXCEEDS_DEBT");
    expect(await sumOf(beta)).toBe(-400);
  });

  it("a commission payment is +amount and brings the direct supplier to 0, audited", async () => {
    const { entry, balanceCents } = await as(platform, (tx) =>
      recordCommissionPayment(tx, platform, {
        supplierId: beta,
        amountCents: 400,
      }),
    );
    expect(entry).toMatchObject({
      type: "commission_payment",
      amountCents: 400,
      description: "Uplata provizije",
      reference: null,
    });
    expect(balanceCents).toBe(0);
    const [audit] = await auditOf(String(entry.id));
    expect(audit?.action).toBe("ledger.recordCommissionPayment");
    const ledger = await as(betaOwner, (tx) => getOwnLedger(tx, betaOwner));
    expect(ledger.totals).toMatchObject({
      balanceCents: 0,
      commissionCents: 400,
      commissionPaidCents: 400,
    });
  });

  it("a supplier that owes nothing (balance 0 or the platform owes it) cannot record a commission payment", async () => {
    for (const supplierId of [beta, alfa]) {
      expect(await sumOf(supplierId)).toBeGreaterThanOrEqual(0);
      await expect(
        as(platform, (tx) =>
          recordCommissionPayment(tx, platform, { supplierId, amountCents: 1 }),
        ),
      ).rejects.toMatchObject({ reason: "COMMISSION_PAYMENT_EXCEEDS_DEBT" });
    }
  });

  it("an adjustment keeps its sign and its reason, audited", async () => {
    const { entry, balanceCents } = await as(platform, (tx) =>
      recordAdjustment(tx, platform, {
        supplierId: alfa,
        amountCents: -150,
        description: "Ispravka dostave",
      }),
    );
    expect(entry).toMatchObject({
      type: "adjustment",
      amountCents: -150,
      description: "Ispravka dostave",
    });
    expect(balanceCents).toBe(-150);
    const [audit] = await auditOf(String(entry.id));
    expect(audit?.action).toBe("ledger.recordAdjustment");
  });

  it("writes to a buyer's or an unknown id are NotFound; non-platform actors NotFound", async () => {
    await expect(
      as(platform, (tx) =>
        recordAdjustment(tx, platform, {
          supplierId: buyer,
          amountCents: 10,
          description: "x",
        }),
      ),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      as(alfaOwner, (tx) =>
        recordCommissionPayment(tx, alfaOwner, {
          supplierId: alfa,
          amountCents: 10,
        }),
      ),
    ).rejects.toBeInstanceOf(NotFound);
  });

  it("two payouts at the same moment: the second waits for the first and then sees its payout (409)", async () => {
    await as(platform, (tx) =>
      recordAdjustment(tx, platform, {
        supplierId: gama,
        amountCents: 1_000,
        description: "Početno stanje",
      }),
    );
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    let firstWritten!: () => void;
    const written = new Promise<void>((resolve) => (firstWritten = resolve));

    const first = as(platform, async (tx) => {
      await recordPayout(tx, platform, { supplierId: gama, amountCents: 600 });
      firstWritten();
      await hold; // keep the transaction (and its lock) open
    });
    await written;
    const second = as(platform, (tx) =>
      recordPayout(tx, platform, { supplierId: gama, amountCents: 600 }),
    ).catch((e: unknown) => e);

    // The second one must be waiting on the lock, not reading the old balance next to the open first one.
    const deadline = Date.now() + 5_000;
    while ((await waitingAdvisoryLocks()) < 1) {
      if (Date.now() > deadline) {
        release();
        await first;
        throw new Error("the second payout never waited for the lock");
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    release();
    await first;
    const error = await second;
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("PAYOUT_EXCEEDS_BALANCE");
    expect(await sumOf(gama)).toBe(400);
  });
});

describe("the default commission rate", () => {
  it("the platform reads it, changes it (audited) and the next read answers the new value", async () => {
    expect(
      await as(platform, (tx) => getDefaultCommissionRate(tx, platform)),
    ).toEqual({ rateBps: 800 });
    expect(
      await as(platform, (tx) =>
        setDefaultCommissionRate(tx, platform, { rateBps: 650 }),
      ),
    ).toEqual({ rateBps: 650 });
    const [row] = await owner
      .select()
      .from(settings)
      .where(eq(settings.key, "default_commission_bps"));
    expect(row).toMatchObject({ value: 650, updatedByUserId: platform.userId });
    const audits = await owner
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "settings.update"),
          eq(auditLog.actorUserId, platform.userId),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      entityType: "setting",
      entityId: "default_commission_bps",
      before: { rateBps: 800 },
      after: { rateBps: 650 },
    });

    // The same value again writes nothing.
    await as(platform, (tx) =>
      setDefaultCommissionRate(tx, platform, { rateBps: 650 }),
    );
    const again = await owner
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "settings.update"),
          eq(auditLog.actorUserId, platform.userId),
        ),
      );
    expect(again).toHaveLength(1);
  });

  it("is for the platform only", async () => {
    await expect(
      as(alfaOwner, (tx) =>
        setDefaultCommissionRate(tx, alfaOwner, { rateBps: 0 }),
      ),
    ).rejects.toBeInstanceOf(NotFound);
  });
});

describe("card money booked at checkout but not yet collected (#200)", () => {
  it("an unpaid card sub-order is awaiting payment; a direct one in the same unpaid order never is", async () => {
    const d = await as(platform, (tx) =>
      getSupplierLedger(tx, platform, { supplierId: delta }),
    );
    expect(d.totals).toMatchObject({
      balanceCents: 11_300,
      awaitingCardPaymentCents: 11_300, // sale 12 100 − commission 800
      availableForPayoutCents: 0,
    });
    // Eps's direct sub-order is in the same unpaid order: its commission is not card money.
    const e = await as(platform, (tx) =>
      getSupplierLedger(tx, platform, { supplierId: eps }),
    );
    expect(e.totals).toMatchObject({
      balanceCents: -400,
      awaitingCardPaymentCents: 0,
      availableForPayoutCents: 0,
    });
  });

  it("the payout limit leaves out the awaiting part: only what was added on top can be paid out", async () => {
    await as(platform, (tx) =>
      recordAdjustment(tx, platform, {
        supplierId: delta,
        amountCents: 2_000,
        description: "Bonus",
      }),
    );
    const before = await sumOf(delta);
    expect(before).toBe(13_300);
    const error = await as(platform, (tx) =>
      recordPayout(tx, platform, { supplierId: delta, amountCents: 2_001 }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("PAYOUT_EXCEEDS_BALANCE");
    expect(await sumOf(delta)).toBe(before);

    const { balanceCents } = await as(platform, (tx) =>
      recordPayout(tx, platform, { supplierId: delta, amountCents: 2_000 }),
    );
    expect(balanceCents).toBe(11_300);
  });

  it("once the order is paid, the whole balance can be paid out", async () => {
    // As app.recompute_order would after the receipt (the worker, D11-B2).
    await owner
      .update(subOrders)
      .set({ orderPaymentStatus: "paid" })
      .where(inArray(subOrders.orderId, [order3Id]));
    const d = await as(platform, (tx) =>
      getSupplierLedger(tx, platform, { supplierId: delta }),
    );
    expect(d.totals).toMatchObject({
      awaitingCardPaymentCents: 0,
      availableForPayoutCents: 11_300,
    });
    const { balanceCents } = await as(platform, (tx) =>
      recordPayout(tx, platform, { supplierId: delta, amountCents: 11_300 }),
    );
    expect(balanceCents).toBe(0);
  });
});
