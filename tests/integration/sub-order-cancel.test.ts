/**
 * Cancelling a sub-order through `transitionSubOrder` (D12-B1 part 2, with its D12-B2 tests) against a real Postgres
 * with RLS on: the reversal entries per mode (a cancelled sub-order sums to 0), the reason and who cancelled, the
 * event, the platform's audit entry, the order's status and payment status after `app.recompute_order`, the buyer's
 * block while a card payment is open, and a paid card part: cancelled like any other, the order `refund_due` and a
 * `payment.refund` job in the same transaction (part 3; the refund itself: place-order.test.ts).
 *
 * Orders, sub-orders, checkout ledger entries and payments are inserted directly as the owner (checkout is tested in
 * place-order.test.ts), with the columns checkout and `recompute_order` write. One sub-order per supplier and order:
 *
 *   DIR   S direct, pending                                  → the buyer cancels: commission reversed, order cancelled
 *   CARD  S card, pending (unpaid) + T direct, pending       → the buyer cancels S: both reversed, awaiting −11300,
 *                                                             nothing left to pay by card
 *   OPEN  S card, pending + T direct, pending; a PENDING card payment
 *                                                           → buyer on S: 409 PAYMENT_PENDING; buyer on T: allowed;
 *                                                             a supplier member on S: allowed
 *   PAID  S card, confirmed; order paid (receipt)            → the supplier cancels: reversed, `refund_due`, a refund job
 *   PLAT  S direct, confirmed                                → the platform cancels: audited
 *   OPENP S card, pending; a PENDING card payment             → the platform may cancel it (only the buyer waits)
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { OrderPaymentStatus } from "@/lib/schemas/order";
import type { BuyerSnapshot, DeliverySnapshot } from "@/lib/schemas/proforma";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict } from "@/server/domain/errors";
import { getSupplierLedger } from "@/server/domain/ledger";
import { stopWebBoss } from "@/server/jobs/boss";
import { transitionSubOrder } from "@/server/domain/sub-order-transitions";
import { payOrder } from "@/server/payments/pay-order";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  orders,
  subOrders,
  subOrderEvents,
  payments,
  orderPayments,
  ledgerEntries,
  auditLog,
  orgProfiles,
} = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_scB_${run}`;
const s = `t_scS_${run}`;
const t = `t_scT_${run}`;
const orgIds = [buyer, s, t];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const buyerOwner = actor(buyer, "buyer");
const sMember = actor(s, "supplier", "member");
const platform = actor(`t_scP_${run}`, "platform");
const people = [buyerOwner, sMember, platform];

const snapshot: BuyerSnapshot = {
  legal_name: `Hotel Cancel ${run}`,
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

const GROSS = 12_100;
const COMMISSION = 800;

type SubSpec = {
  key: string;
  supplier: string;
  mode: "direct" | "platform";
  status: "pending" | "confirmed";
};
type OrderSpec = { key: string; payment: OrderPaymentStatus; subs: SubSpec[] };
const ORDERS: OrderSpec[] = [
  {
    key: "DIR",
    payment: "not_applicable",
    subs: [{ key: "dir", supplier: s, mode: "direct", status: "pending" }],
  },
  {
    key: "CARD",
    payment: "unpaid",
    subs: [
      { key: "cardS", supplier: s, mode: "platform", status: "pending" },
      { key: "cardT", supplier: t, mode: "direct", status: "pending" },
    ],
  },
  {
    key: "OPEN",
    payment: "unpaid",
    subs: [
      { key: "openS", supplier: s, mode: "platform", status: "pending" },
      { key: "openT", supplier: t, mode: "direct", status: "pending" },
    ],
  },
  {
    key: "PAID",
    payment: "paid",
    subs: [{ key: "paid", supplier: s, mode: "platform", status: "confirmed" }],
  },
  {
    key: "PLAT",
    payment: "not_applicable",
    subs: [{ key: "plat", supplier: s, mode: "direct", status: "confirmed" }],
  },
  {
    key: "OPENP",
    payment: "unpaid",
    subs: [{ key: "openP", supplier: s, mode: "platform", status: "pending" }],
  },
];
const orderOf: Record<string, string> = {};
const subOf: Record<string, string> = {};
for (const o of ORDERS) {
  orderOf[o.key] = randomUUID();
  for (const sub of o.subs) subOf[sub.key] = randomUUID();
}
const orderIds = Object.values(orderOf);
/** The `payment.refund` jobs of an order (D12-B1 part 3). */
const refundJobs = async (key: string) =>
  (
    await owner.execute<{ data: unknown }>(
      sql`select data from pgboss.job where name = 'payment.refund' and data->>'orderId' = ${orderOf[key]!}`,
    )
  ).rows.map((r) => r.data);
const subIds = Object.values(subOf);
const paymentIds = {
  open: randomUUID(),
  paid: randomUUID(),
  openP: randomUUID(),
};

const cancel = (a: Actor, key: string, reason = "Ne treba nam više") =>
  withTx(a, (tx) =>
    transitionSubOrder(tx, a, {
      subOrderId: subOf[key]!,
      event: "cancel",
      reason,
    }),
  );
const refusal = (p: Promise<unknown>) => p.catch((e: unknown) => e);

async function subRow(key: string) {
  const [row] = await owner
    .select()
    .from(subOrders)
    .where(eq(subOrders.id, subOf[key]!));
  return row!;
}
async function orderRow(key: string) {
  const [row] = await owner
    .select()
    .from(orders)
    .where(eq(orders.id, orderOf[key]!));
  return row!;
}
async function entriesOf(key: string) {
  return owner
    .select({ type: ledgerEntries.type, amount: ledgerEntries.amountCents })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.subOrderId, subOf[key]!))
    .orderBy(asc(ledgerEntries.id));
}
async function eventsOf(key: string) {
  return owner
    .select()
    .from(subOrderEvents)
    .where(eq(subOrderEvents.subOrderId, subOf[key]!));
}
const awaitingOf = async (supplierId: string) =>
  (
    await withTx(platform, (tx) =>
      getSupplierLedger(tx, platform, { supplierId }),
    )
  ).totals.awaitingCardPaymentCents;

beforeAll(async () => {
  await owner.insert(schema.user).values(
    people.map((p) => ({
      id: p.userId,
      name: p.userId,
      email: `${p.userId.toLowerCase()}@example.test`,
    })),
  );
  await owner.insert(schema.organization).values(
    orgIds.map((org) => ({
      id: org,
      name: org,
      slug: org,
      createdAt: new Date(),
    })),
  );
  await owner.insert(orgProfiles).values(
    orgIds.map((org) => ({
      organizationId: org,
      type: org === buyer ? ("buyer" as const) : ("supplier" as const),
      status: "approved" as const,
      legalName: `Cancel ${org}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${org.toLowerCase()}@example.test`,
    })),
  );
  await owner.insert(orders).values(
    ORDERS.map((o) => ({
      id: orderOf[o.key]!,
      number: `ORD-2026-C${run}${o.key}`,
      buyerOrgId: buyer,
      placedByUserId: buyerOwner.userId,
      idempotencyKey: randomUUID(),
      requestHash: "test",
      paymentStatus: o.payment,
      buyerSnapshot: snapshot,
      deliverySnapshot: delivery,
      netCents: 10_000 * o.subs.length,
      vatCents: 2_100 * o.subs.length,
      grossCents: GROSS * o.subs.length,
    })),
  );
  const subs = ORDERS.flatMap((o) =>
    o.subs.map((sub, i) => ({ order: o, sub, position: i + 1 })),
  );
  await owner.insert(subOrders).values(
    subs.map(({ order, sub, position }) => ({
      id: subOf[sub.key]!,
      orderId: orderOf[order.key]!,
      number: `ORD-2026-C${run}${order.key}-${position}`,
      buyerOrgId: buyer,
      supplierOrgId: sub.supplier,
      mode: sub.mode,
      status: sub.status,
      orderPaymentStatus: order.payment,
      buyerSnapshot: snapshot,
      deliverySnapshot: delivery,
      netCents: 10_000,
      vatCents: 2_100,
      grossCents: GROSS,
      commissionBps: 800,
      commissionCents: COMMISSION,
    })),
  );
  // The checkout entries (012 §4): platform sale +gross and commission −commission, direct commission only.
  await owner.insert(ledgerEntries).values(
    subs.flatMap(({ sub }) => [
      ...(sub.mode === "platform"
        ? [
            {
              supplierOrgId: sub.supplier,
              subOrderId: subOf[sub.key]!,
              type: "sale" as const,
              amountCents: GROSS,
              description: "Prodaja",
              createdByUserId: buyerOwner.userId,
            },
          ]
        : []),
      {
        supplierOrgId: sub.supplier,
        subOrderId: subOf[sub.key]!,
        type: "commission" as const,
        amountCents: -COMMISSION,
        description: "Provizija",
        createdByUserId: buyerOwner.userId,
      },
    ]),
  );
  await owner.insert(payments).values([
    {
      id: paymentIds.open,
      orderId: orderOf.OPEN!,
      buyerOrgId: buyer,
      idempotencyKey: randomUUID(),
      providerRef: `t_${run}_open`,
      status: "pending",
      amountCents: GROSS,
    },
    {
      id: paymentIds.openP,
      orderId: orderOf.OPENP!,
      buyerOrgId: buyer,
      idempotencyKey: randomUUID(),
      providerRef: `t_${run}_openp`,
      status: "pending",
      amountCents: GROSS,
    },
    {
      id: paymentIds.paid,
      orderId: orderOf.PAID!,
      buyerOrgId: buyer,
      idempotencyKey: randomUUID(),
      providerRef: `t_${run}_paid`,
      status: "succeeded",
      amountCents: GROSS,
    },
  ]);
  await owner.insert(orderPayments).values({
    orderId: orderOf.PAID!,
    buyerOrgId: buyer,
    type: "receipt",
    amountCents: GROSS,
    paymentId: paymentIds.paid,
  });
});

afterAll(async () => {
  try {
    await owner.execute(
      sql`delete from pgboss.job where name = 'payment.refund' and data->>'orderId' in (${sql.join(
        orderIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    await owner
      .delete(auditLog)
      .where(eq(auditLog.actorUserId, platform.userId));
    await owner
      .delete(subOrderEvents)
      .where(inArray(subOrderEvents.subOrderId, subIds));
    await owner
      .delete(ledgerEntries)
      .where(inArray(ledgerEntries.subOrderId, subIds));
    await owner
      .delete(orderPayments)
      .where(inArray(orderPayments.orderId, orderIds));
    await owner.delete(payments).where(inArray(payments.orderId, orderIds));
    await owner.delete(subOrders).where(inArray(subOrders.id, subIds));
    await owner.delete(orders).where(inArray(orders.id, orderIds));
    await owner
      .delete(orgProfiles)
      .where(inArray(orgProfiles.organizationId, orgIds));
    await owner
      .delete(schema.organization)
      .where(inArray(schema.organization.id, orgIds));
    await owner.delete(schema.user).where(
      inArray(
        schema.user.id,
        people.map((p) => p.userId),
      ),
    );
  } finally {
    await stopWebBoss();
    await ownerPool.end();
    await closeDb();
  }
});

describe("cancelling a sub-order", () => {
  it("the buyer cancels a pending direct sub-order: commission reversed (sum 0), reason and canceller kept, order cancelled", async () => {
    expect(await cancel(buyerOwner, "dir", "Pogrešna količina")).toEqual({
      subOrderId: subOf.dir,
      status: "cancelled",
    });
    const sub = await subRow("dir");
    expect([sub.status, sub.cancelReason, sub.cancelledByUserId]).toEqual([
      "cancelled",
      "Pogrešna količina",
      buyerOwner.userId,
    ]);
    expect(await entriesOf("dir")).toEqual([
      { type: "commission", amount: -COMMISSION },
      { type: "commission_reversal", amount: COMMISSION },
    ]);
    const events = await eventsOf("dir");
    expect(
      events.map((e) => [e.fromStatus, e.toStatus, e.actorUserId, e.note]),
    ).toEqual([
      ["pending", "cancelled", buyerOwner.userId, "Pogrešna količina"],
    ]);
    const order = await orderRow("DIR");
    expect([order.status, order.paymentStatus]).toEqual([
      "cancelled",
      "not_applicable",
    ]);
  });

  it("a cancelled sub-order cannot be cancelled again (409), and nothing is booked twice", async () => {
    const err = await refusal(cancel(buyerOwner, "dir"));
    expect(err).toBeInstanceOf(Conflict);
    expect((err as Conflict).reason).toBe("SUB_ORDER_STATUS_INVALID");
    expect(await entriesOf("dir")).toHaveLength(2);
  });

  it("the buyer cancels an unpaid card sub-order: sale and commission reversed, no longer awaiting card payment, nothing left to pay", async () => {
    const awaitingBefore = await awaitingOf(s);
    await cancel(buyerOwner, "cardS");

    expect(await entriesOf("cardS")).toEqual([
      { type: "sale", amount: GROSS },
      { type: "commission", amount: -COMMISSION },
      { type: "sale_reversal", amount: -GROSS },
      { type: "commission_reversal", amount: COMMISSION },
    ]);
    // #202: the card money of this sub-order is no longer counted as awaiting payment.
    expect(awaitingBefore - (await awaitingOf(s))).toBe(GROSS - COMMISSION);

    const order = await orderRow("CARD");
    expect([order.status, order.paymentStatus]).toEqual([
      "in_progress", // T's direct part is still pending
      "not_applicable",
    ]);
    expect((await subRow("cardT")).orderPaymentStatus).toBe("not_applicable");
    const err = await refusal(payOrder(buyerOwner, { orderId: orderOf.CARD! }));
    expect(err).toBeInstanceOf(Conflict);
    expect((err as Conflict).reason).toBe("NOTHING_TO_PAY");
    // Nothing was paid, so nothing goes back.
    expect(await refundJobs("CARD")).toEqual([]);
  });

  it("while a card payment is open (created or pending) the buyer cannot cancel the card part (409 PAYMENT_PENDING, nothing written) — but may cancel the direct part", async () => {
    for (const status of ["created", "pending"] as const) {
      // `created` = the gateway has not answered yet; the attempt goes on to `pending`.
      await owner
        .update(payments)
        .set({
          status,
          providerRef: status === "created" ? null : `t_${run}_open`,
        })
        .where(eq(payments.id, paymentIds.open));
      const err = await refusal(cancel(buyerOwner, "openS"));
      expect(err, status).toBeInstanceOf(Conflict);
      expect((err as Conflict).reason, status).toBe("PAYMENT_PENDING");
    }
    expect((await subRow("openS")).status).toBe("pending");
    expect(await entriesOf("openS")).toHaveLength(2);
    expect(await eventsOf("openS")).toHaveLength(0);

    await cancel(buyerOwner, "openT");
    expect((await subRow("openT")).status).toBe("cancelled");
  });

  it("the supplier (a member) may cancel the card part while the buyer's payment is open", async () => {
    await cancel(sMember, "openS", "Nema na stanju");
    const sub = await subRow("openS");
    expect([sub.status, sub.cancelledByUserId]).toEqual([
      "cancelled",
      sMember.userId,
    ]);
    const res = await owner.execute<{ s: string }>(
      sql`select coalesce(sum(amount_cents), 0)::bigint as s from ledger_entries where sub_order_id = ${subOf.openS}`,
    );
    expect(Number(res.rows[0]!.s)).toBe(0);
    expect((await orderRow("OPEN")).status).toBe("cancelled");
    expect(await refundJobs("OPEN")).toEqual([]);
  });

  it("a paid card sub-order is cancelled like any other: reversed, the order `refund_due`, ONE refund job for the order in the same transaction", async () => {
    expect(await refundJobs("PAID")).toEqual([]);
    await cancel(sMember, "paid", "Nema na stanju");

    expect((await subRow("paid")).status).toBe("cancelled");
    expect(await entriesOf("paid")).toEqual([
      { type: "sale", amount: GROSS },
      { type: "commission", amount: -COMMISSION },
      { type: "sale_reversal", amount: -GROSS },
      { type: "commission_reversal", amount: COMMISSION },
    ]);
    expect(await eventsOf("paid")).toHaveLength(1);
    const order = await orderRow("PAID");
    // The receipt is still there and nothing is due any more: the money goes back.
    expect([order.status, order.paymentStatus]).toEqual([
      "cancelled",
      "refund_due",
    ]);
    expect(await refundJobs("PAID")).toEqual([{ orderId: orderOf.PAID! }]);
  });

  it("the platform cancels a confirmed sub-order, and a card one while the buyer's payment is open; only the platform's cancellations are audited", async () => {
    await cancel(platform, "openP", "Kupac je odustao");
    expect((await subRow("openP")).status).toBe("cancelled");
    await cancel(platform, "plat", "Dobavljač ne može isporučiti");
    expect((await subRow("plat")).status).toBe("cancelled");
    expect(await entriesOf("plat")).toEqual([
      { type: "commission", amount: -COMMISSION },
      { type: "commission_reversal", amount: COMMISSION },
    ]);
    const audits = await owner
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "subOrder.cancel"),
          inArray(auditLog.entityId, subIds),
        ),
      );
    expect(audits.map((a) => a.entityId).sort()).toEqual(
      [subOf.plat, subOf.openP].sort(),
    );
    expect(audits.find((a) => a.entityId === subOf.plat)).toMatchObject({
      entityId: subOf.plat,
      actorUserId: platform.userId,
      before: { status: "confirmed" },
      after: { status: "cancelled", reason: "Dobavljač ne može isporučiti" },
    });
  });

  it("every cancelled sub-order sums to 0 in the ledger", async () => {
    const res = await owner.execute<{ id: string; s: string }>(sql`
      select s.id, coalesce(sum(e.amount_cents), 0)::bigint as s
        from sub_orders s left join ledger_entries e on e.sub_order_id = s.id
       where s.id in ${subIds} and s.status = 'cancelled'
       group by s.id`);
    expect(res.rows.length).toBe(7); // dir, cardS, openS, openT, paid, plat, openP
    expect(res.rows.every((r) => Number(r.s) === 0)).toBe(true);
  });
});
