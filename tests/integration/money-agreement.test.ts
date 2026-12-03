/**
 * D11-B3 — two money rules that exist in TWO places must agree, for many random cases (fast-check, real Postgres):
 *
 *   1. Payment status: `app.recompute_order()` (SQL, writes `orders.payment_status` and the copy on every sub-order)
 *      and `paymentStatus(amountDueCents(…), paidCents(…))` (money.ts, used by the domain) — unpaid / paid /
 *      refund_due / not_applicable.
 *   2. Balance = Σ entries (CLAUDE.md rule 9): the ledger services' totals (one SQL sum per entry type, combined in
 *      money.ts) against plain SQL sums over the supplier's rows.
 *
 * Orders, sub-orders, payments and entries are inserted as the owner (exact amounts, any state); `recompute_order`
 * runs as the worker, the ledger reads run as the platform admin (RLS on).
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import fc from "fast-check";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { BuyerSnapshot, DeliverySnapshot } from "@/lib/schemas/proforma";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withSystemTx, withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  getSupplierLedger,
  listSupplierBalances,
} from "@/server/domain/ledger";
import {
  amountDueCents,
  paidCents,
  paymentStatus,
} from "@/server/domain/money";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orgProfiles, orders, subOrders, orderPayments, ledgerEntries } = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_maB_${run}`;
/** Four suppliers: one sub-order per supplier and order (sub_orders_order_supplier_uq). */
const suppliers = [0, 1, 2, 3].map((i) => `t_maS${i}_${run}`);
const orgIds = [buyer, ...suppliers];
const buyerUser = `u_${buyer}`;
const platform: Actor = {
  userId: `u_t_maP_${run}`,
  orgId: `t_maP_${run}`,
  orgType: "platform",
  role: "owner",
};

const snapshot: BuyerSnapshot = {
  legal_name: `Kupac ${run}`,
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
let orderSeq = 0;

type Sub = {
  mode: "direct" | "platform";
  cancelled: boolean;
  netCents: number;
};
type Row = { type: "receipt" | "refund"; amountCents: number };

/** Inserts one order with its sub-orders (21 % VAT; net is a multiple of 100, so VAT is exact). */
async function insertOrder(subs: readonly Sub[]): Promise<string> {
  const id = randomUUID();
  orderSeq += 1;
  const number = `ORD-2026-A${run}${orderSeq}`;
  const vat = (net: number) => (net * 21) / 100;
  const net = subs.reduce((s, x) => s + x.netCents, 0);
  await owner.insert(orders).values({
    id,
    number,
    buyerOrgId: buyer,
    placedByUserId: buyerUser,
    idempotencyKey: randomUUID(),
    requestHash: "test",
    buyerSnapshot: snapshot,
    deliverySnapshot: delivery,
    netCents: net,
    vatCents: vat(net),
    grossCents: net + vat(net),
    status: "in_progress",
    paymentStatus: "unpaid",
  });
  await owner.insert(subOrders).values(
    subs.map((s, i) => ({
      orderId: id,
      number: `${number}-${i + 1}`,
      buyerOrgId: buyer,
      supplierOrgId: suppliers[i]!,
      mode: s.mode,
      status: s.cancelled ? ("cancelled" as const) : ("pending" as const),
      cancelReason: s.cancelled ? "Test" : null,
      orderPaymentStatus: "unpaid" as const,
      buyerSnapshot: snapshot,
      deliverySnapshot: delivery,
      netCents: s.netCents,
      vatCents: vat(s.netCents),
      grossCents: s.netCents + vat(s.netCents),
      commissionBps: 800,
      commissionCents: (s.netCents * 8) / 100,
    })),
  );
  return id;
}

beforeAll(async () => {
  const now = new Date();
  await owner.insert(schema.user).values(
    [buyerUser, platform.userId].map((id) => ({
      id,
      name: id,
      email: `${id.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((o) => ({ id: o, name: o, slug: o, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((o) => ({
      organizationId: o,
      type: o === buyer ? ("buyer" as const) : ("supplier" as const),
      status: "approved" as const,
      legalName: `Firma ${o}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${o.toLowerCase()}@example.test`,
    })),
  );
});

afterAll(async () => {
  try {
    const mine = sql`select id from orders where buyer_org_id = ${buyer}`;
    await owner.execute(
      sql`delete from ledger_entries where supplier_org_id in (${sql.join(
        suppliers.map((s) => sql`${s}`),
        sql`, `,
      )})`,
    );
    await owner.execute(
      sql`delete from order_payments where order_id in (${mine})`,
    );
    await owner.execute(
      sql`delete from sub_orders where order_id in (${mine})`,
    );
    await owner.delete(orders).where(eq(orders.buyerOrgId, buyer));
    await owner
      .delete(orgProfiles)
      .where(inArray(orgProfiles.organizationId, orgIds));
    await owner
      .delete(schema.organization)
      .where(inArray(schema.organization.id, orgIds));
    await owner
      .delete(schema.user)
      .where(inArray(schema.user.id, [buyerUser, platform.userId]));
  } finally {
    await ownerPool.end();
    await closeDb();
  }
});

// ───────────────────────── 1. payment status: SQL = money.ts ─────────────────────────

const subArb: fc.Arbitrary<Sub> = fc.record({
  mode: fc.constantFrom("direct" as const, "platform" as const),
  cancelled: fc.boolean(),
  netCents: fc.integer({ min: 1, max: 50_000 }).map((n) => n * 100),
});
/** How the buyer paid, relative to what is due — so every status comes up, not only `unpaid`. */
type Plan = {
  kind: "none" | "exact" | "less" | "more" | "exactThenRefund";
  delta: number;
};
const planArb: fc.Arbitrary<Plan> = fc.record({
  kind: fc.constantFrom("none", "exact", "less", "more", "exactThenRefund"),
  delta: fc.integer({ min: 1, max: 100_000 }),
});

/**
 * Fixed cases, run before the random ones: one per status, so the coverage check below never depends on the
 * random draw (a 40-run draw could miss "paid", which failed CI by chance). €100 net platform → €121 due.
 */
const platformSub: Sub = {
  mode: "platform",
  cancelled: false,
  netCents: 10_000,
};
const statusExamples: [Sub[], Plan][] = [
  [[{ ...platformSub, mode: "direct" }], { kind: "none", delta: 1 }], // not_applicable
  [[platformSub], { kind: "none", delta: 1 }], // unpaid
  [[platformSub], { kind: "exact", delta: 1 }], // paid
  [[platformSub], { kind: "more", delta: 500 }], // refund_due
];

function paymentsFor(due: number, { kind, delta }: Plan): Row[] {
  switch (kind) {
    case "exact":
      return due > 0 ? [{ type: "receipt", amountCents: due }] : [];
    case "less":
      return due > delta ? [{ type: "receipt", amountCents: due - delta }] : [];
    case "more":
      return [{ type: "receipt", amountCents: due + delta }];
    case "exactThenRefund":
      return due > 0
        ? [
            { type: "receipt", amountCents: due },
            { type: "refund", amountCents: Math.min(delta, due) },
          ]
        : [];
    default:
      return [];
  }
}

describe("payment status: app.recompute_order() agrees with money.ts", () => {
  it("for random orders (modes, cancellations) and payments, the order and every sub-order get money.ts's status", async () => {
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.array(subArb, { minLength: 1, maxLength: 4 }),
        planArb,
        async (subs, plan) => {
          const due = amountDueCents(
            subs.map((s) => ({
              mode: s.mode,
              cancelled: s.cancelled,
              grossCents: s.netCents + (s.netCents * 21) / 100,
            })),
          );
          const rows = paymentsFor(due, plan);
          const expected = paymentStatus(due, paidCents(rows));
          seen.add(expected);

          const orderId = await insertOrder(subs);
          if (rows.length > 0) {
            await owner.insert(orderPayments).values(
              rows.map((r) => ({
                orderId,
                buyerOrgId: buyer,
                type: r.type,
                amountCents: r.amountCents,
                recordedByUserId: buyerUser,
              })),
            );
          }
          // As the worker would after a gateway event (D11-B2d).
          await withSystemTx((tx) =>
            tx.execute(sql`select app.recompute_order(${orderId})`),
          );

          const [order] = await owner
            .select({ s: orders.paymentStatus })
            .from(orders)
            .where(eq(orders.id, orderId));
          const copies = await owner
            .select({ s: subOrders.orderPaymentStatus })
            .from(subOrders)
            .where(eq(subOrders.orderId, orderId));
          expect(order!.s).toBe(expected);
          expect(copies.map((c) => c.s)).toEqual(subs.map(() => expected));
        },
      ),
      { numRuns: 40, examples: statusExamples },
    );
    // Every status must have been checked at least once (otherwise the test proves less than it says); the fixed
    // `statusExamples` guarantee it (fast-check runs them first, inside `numRuns`), the random runs add variety.
    expect([...seen].sort()).toEqual([
      "not_applicable",
      "paid",
      "refund_due",
      "unpaid",
    ]);
  });
});

// ───────────────────────── 2. balance = Σ entries ─────────────────────────

type Entry = {
  type: "payout" | "adjustment" | "commission_payment";
  amountCents: number;
};
const entryArb: fc.Arbitrary<Entry> = fc.oneof(
  fc
    .integer({ min: 1, max: 1_000_000 })
    .map((n) => ({ type: "payout" as const, amountCents: -n })),
  fc
    .integer({ min: -1_000_000, max: 1_000_000 })
    .filter((n) => n !== 0)
    .map((n) => ({ type: "adjustment" as const, amountCents: n })),
  fc
    .integer({ min: 1, max: 1_000_000 })
    .map((n) => ({ type: "commission_payment" as const, amountCents: n })),
);

/** The reference: plain SQL over the supplier's rows (owner, no RLS, no money.ts). */
async function sqlTotals(supplierId: string) {
  const res = await owner.execute<{
    balance: string;
    commission: string;
    paid_out: string;
    commission_paid: string;
    awaiting: string;
    available: string;
  }>(sql`
    with t as (
      select coalesce(sum(l.amount_cents), 0) as balance,
             coalesce(-sum(l.amount_cents) filter (where l.type in ('commission', 'commission_reversal')), 0) as commission,
             coalesce(-sum(l.amount_cents) filter (where l.type = 'payout'), 0) as paid_out,
             coalesce(sum(l.amount_cents) filter (where l.type = 'commission_payment'), 0) as commission_paid,
             -- #200: card sub-orders of a still unpaid order are booked but not collected.
             coalesce(sum(l.amount_cents) filter (where s.mode = 'platform' and s.order_payment_status = 'unpaid'), 0) as awaiting
        from ledger_entries l left join sub_orders s on s.id = l.sub_order_id
       where l.supplier_org_id = ${supplierId})
    select balance::bigint, commission::bigint, paid_out::bigint, commission_paid::bigint, awaiting::bigint,
           greatest(balance - awaiting, 0)::bigint as available
      from t`);
  const r = res.rows[0]!;
  return {
    balanceCents: Number(r.balance),
    commissionCents: Number(r.commission),
    paidOutCents: Number(r.paid_out),
    commissionPaidCents: Number(r.commission_paid),
    awaitingCardPaymentCents: Number(r.awaiting),
    availableForPayoutCents: Number(r.available),
  };
}

describe("balance = Σ entries: the ledger services agree with plain SQL sums", () => {
  const supplier = suppliers[0]!;

  beforeAll(async () => {
    // One platform sale and its commission, one cancelled sale with its reversals (they sum to 0). Both orders are
    // unpaid, so the live sale is also "awaiting card payment" (#200) and random payouts move only the available part.
    const live = await insertOrder([
      { mode: "platform", cancelled: false, netCents: 10_000 },
    ]);
    const gone = await insertOrder([
      { mode: "platform", cancelled: true, netCents: 5_000 },
    ]);
    const subOf = async (orderId: string) =>
      (
        await owner
          .select({ id: subOrders.id })
          .from(subOrders)
          .where(eq(subOrders.orderId, orderId))
      )[0]!.id;
    const [s1, s2] = [await subOf(live), await subOf(gone)];
    await owner.insert(ledgerEntries).values([
      {
        supplierOrgId: supplier,
        subOrderId: s1,
        type: "sale",
        amountCents: 12_100,
        description: "Prodaja",
      },
      {
        supplierOrgId: supplier,
        subOrderId: s1,
        type: "commission",
        amountCents: -800,
        description: "Provizija",
      },
      {
        supplierOrgId: supplier,
        subOrderId: s2,
        type: "sale",
        amountCents: 6_050,
        description: "Prodaja",
      },
      {
        supplierOrgId: supplier,
        subOrderId: s2,
        type: "commission",
        amountCents: -400,
        description: "Provizija",
      },
      {
        supplierOrgId: supplier,
        subOrderId: s2,
        type: "sale_reversal",
        amountCents: -6_050,
        description: "Storno",
      },
      {
        supplierOrgId: supplier,
        subOrderId: s2,
        type: "commission_reversal",
        amountCents: 400,
        description: "Storno",
      },
    ]);
  });

  it("for random payouts, adjustments and commission payments (also a negative balance): one supplier's ledger and the overview row = SQL", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(entryArb, { minLength: 0, maxLength: 8 }),
        async (entries) => {
          const inserted =
            entries.length === 0
              ? []
              : await owner
                  .insert(ledgerEntries)
                  .values(
                    entries.map((e) => ({
                      supplierOrgId: supplier,
                      type: e.type,
                      amountCents: e.amountCents,
                      description: "Test",
                    })),
                  )
                  .returning({ id: ledgerEntries.id });
          try {
            const expected = await sqlTotals(supplier);
            const ledger = await withTx(platform, (tx) =>
              getSupplierLedger(tx, platform, { supplierId: supplier }),
            );
            expect(ledger.totals).toEqual(expected);

            const overview = await withTx(platform, async (tx) => {
              const first = await listSupplierBalances(tx, platform, {
                pageSize: 100,
              });
              const pages = Math.ceil(first.total / 100);
              const items = [...first.items];
              for (let page = 2; page <= pages; page++) {
                items.push(
                  ...(
                    await listSupplierBalances(tx, platform, {
                      page,
                      pageSize: 100,
                    })
                  ).items,
                );
              }
              return items;
            });
            const row = overview.find((r) => r.supplierId === supplier)!;
            // The row = the supplier's name and status + its totals, which must match the SQL reference.
            expect(row).toEqual({
              supplierId: row.supplierId,
              legalName: row.legalName,
              status: row.status,
              ...expected,
            });
          } finally {
            if (inserted.length > 0) {
              await owner.delete(ledgerEntries).where(
                inArray(
                  ledgerEntries.id,
                  inserted.map((r) => r.id),
                ),
              );
            }
          }
        },
      ),
      { numRuns: 30 },
    );
  });
});
