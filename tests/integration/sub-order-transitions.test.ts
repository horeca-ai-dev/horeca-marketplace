/**
 * `transitionSubOrder` (D12-B1, with its D12-B2 tests) against a real Postgres with RLS on: the supplier confirms,
 * ships and delivers its own sub-orders; every change writes one `sub_order_events` row and recomputes the order;
 * M2 (an unpaid card sub-order cannot ship); another supplier gets 404; two clicks at the same time change it once.
 *
 * Orders and sub-orders are inserted directly as the owner (checkout is tested in place-order.test.ts), with the same
 * copied columns the checkout and `app.recompute_order` write (`order_payment_status` on the sub-order). One
 * sub-order per supplier and order, so each case is its own order:
 *
 *   D  direct, pending                       → confirm → ship → deliver: the order is completed
 *   U  card, pending, order UNPAID           → confirm is allowed; ship → 409 SUB_ORDER_NOT_PAID
 *   P  card, confirmed, order PAID (receipt) → ship → shipped, the order stays paid
 *   C  direct, pending                       → two confirms at once: one wins, one event
 *   K  direct, confirmed                     → the buyer may not cancel it (409, not 404); cancel is refused for now
 */
import { randomBytes, randomUUID } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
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
import { Conflict, NotFound } from "@/server/domain/errors";
import { transitionSubOrder } from "@/server/domain/sub-order-transitions";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orders, subOrders, subOrderEvents, payments, orderPayments } = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_soB_${run}`;
const supplier = `t_soS_${run}`;
const other = `t_soX_${run}`;
const orgIds = [buyer, supplier, other];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const buyerOwner = actor(buyer, "buyer");
const supplierMember = actor(supplier, "supplier", "member");
const otherSupplier = actor(other, "supplier");
const people = [buyerOwner, supplierMember, otherSupplier];

const snapshot: BuyerSnapshot = {
  legal_name: `Hotel Transition ${run}`,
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

const CASES = ["D", "U", "P", "C", "K"] as const;
type Case = (typeof CASES)[number];
const orderOf = Object.fromEntries(
  CASES.map((c) => [c, randomUUID()]),
) as Record<Case, string>;
const subOf = Object.fromEntries(CASES.map((c) => [c, randomUUID()])) as Record<
  Case,
  string
>;
const orderIds = Object.values(orderOf);
const subIds = Object.values(subOf);
const paymentId = randomUUID();
const GROSS = 12_100;

const as = <T>(a: Actor, fn: Parameters<typeof withTx<T>>[1]) => withTx(a, fn);
const transition = (
  a: Actor,
  input: Parameters<typeof transitionSubOrder>[2],
) => as(a, (tx) => transitionSubOrder(tx, a, input));

async function rowOf(subOrderId: string) {
  const [row] = await owner
    .select()
    .from(subOrders)
    .where(eq(subOrders.id, subOrderId));
  return row!;
}
async function orderRow(orderId: string) {
  const [row] = await owner.select().from(orders).where(eq(orders.id, orderId));
  return row!;
}
/** Waits until `count` sessions wait (directly or behind each other) for the lock held by session `holderPid`. */
async function waitForWaiters(holderPid: number, count: number) {
  for (let i = 0; i < 200; i++) {
    const res = await owner.execute<{ n: number }>(sql`
      with recursive w(pid) as (
        select l.pid from pg_locks l where not l.granted and ${holderPid} = any(pg_blocking_pids(l.pid))
        union
        select l.pid from pg_locks l, w where not l.granted and w.pid = any(pg_blocking_pids(l.pid))
      ) select count(distinct pid)::int as n from w`);
    if (Number(res.rows[0]!.n) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${count} sessions never waited for the lock`);
}
async function eventsOf(subOrderId: string) {
  return owner
    .select()
    .from(subOrderEvents)
    .where(eq(subOrderEvents.subOrderId, subOrderId))
    .orderBy(asc(subOrderEvents.id));
}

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

  const card = (c: Case) => c === "U" || c === "P";
  // The payment status as checkout + recompute_order leave it: a card order unpaid (P: paid by the receipt below),
  // a direct-only order not_applicable — on the order AND copied onto its sub-order.
  const paymentStatus = (c: Case): OrderPaymentStatus =>
    c === "P" ? "paid" : card(c) ? "unpaid" : "not_applicable";
  await owner.insert(orders).values(
    CASES.map((c) => ({
      id: orderOf[c],
      number: `ORD-2026-T${run}${c}`,
      buyerOrgId: buyer,
      placedByUserId: buyerOwner.userId,
      idempotencyKey: randomUUID(),
      requestHash: "test",
      paymentStatus: paymentStatus(c),
      buyerSnapshot: snapshot,
      deliverySnapshot: delivery,
      netCents: 10_000,
      vatCents: 2_100,
      grossCents: GROSS,
    })),
  );
  await owner.insert(subOrders).values(
    CASES.map((c) => ({
      id: subOf[c],
      orderId: orderOf[c],
      number: `ORD-2026-T${run}${c}-1`,
      buyerOrgId: buyer,
      supplierOrgId: supplier,
      mode: card(c) ? ("platform" as const) : ("direct" as const),
      status:
        c === "P" || c === "K" ? ("confirmed" as const) : ("pending" as const),
      orderPaymentStatus: paymentStatus(c),
      buyerSnapshot: snapshot,
      deliverySnapshot: delivery,
      netCents: 10_000,
      vatCents: 2_100,
      grossCents: GROSS,
      commissionBps: 800,
      commissionCents: 800,
    })),
  );
  // P is paid for real, so app.recompute_order keeps it paid: a succeeded card payment and its receipt.
  await owner.insert(payments).values({
    id: paymentId,
    orderId: orderOf.P,
    buyerOrgId: buyer,
    idempotencyKey: randomUUID(),
    providerRef: `t_${run}_pay`,
    status: "succeeded",
    amountCents: GROSS,
  });
  await owner.insert(orderPayments).values({
    orderId: orderOf.P,
    buyerOrgId: buyer,
    type: "receipt",
    amountCents: GROSS,
    paymentId,
  });
});

afterAll(async () => {
  try {
    await owner
      .delete(subOrderEvents)
      .where(inArray(subOrderEvents.subOrderId, subIds));
    await owner
      .delete(orderPayments)
      .where(inArray(orderPayments.orderId, orderIds));
    await owner.delete(payments).where(eq(payments.id, paymentId));
    await owner.delete(subOrders).where(inArray(subOrders.id, subIds));
    await owner.delete(orders).where(inArray(orders.id, orderIds));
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
    await ownerPool.end();
    await closeDb();
  }
});

describe("transitionSubOrder", () => {
  it("a supplier member confirms, ships and delivers a direct sub-order; each step is one event; the order completes", async () => {
    const before = await rowOf(subOf.D);
    expect(
      await transition(supplierMember, {
        subOrderId: subOf.D,
        event: "confirm",
      }),
    ).toEqual({ subOrderId: subOf.D, status: "confirmed" });
    const confirmed = await rowOf(subOf.D);
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.statusChangedAt.getTime()).toBeGreaterThanOrEqual(
      before.statusChangedAt.getTime(),
    );
    expect((await orderRow(orderOf.D)).status).toBe("in_progress");

    await transition(supplierMember, { subOrderId: subOf.D, event: "ship" });
    await transition(supplierMember, { subOrderId: subOf.D, event: "deliver" });

    expect((await rowOf(subOf.D)).status).toBe("delivered");
    const order = await orderRow(orderOf.D);
    expect(order.status).toBe("completed");
    expect(order.paymentStatus).toBe("not_applicable");

    const events = await eventsOf(subOf.D);
    expect(
      events.map((e) => [
        e.fromStatus,
        e.toStatus,
        e.actorUserId,
        e.actorOrgId,
      ]),
    ).toEqual([
      ["pending", "confirmed", supplierMember.userId, supplier],
      ["confirmed", "shipped", supplierMember.userId, supplier],
      ["shipped", "delivered", supplierMember.userId, supplier],
    ]);
    expect(events.every((e) => e.buyerOrgId === buyer && e.note === null)).toBe(
      true,
    );
  });

  it("a change that is not legal from the current status is 409 SUB_ORDER_STATUS_INVALID and writes nothing", async () => {
    for (const event of ["confirm", "ship", "deliver"] as const) {
      const err = await transition(supplierMember, {
        subOrderId: subOf.D,
        event,
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Conflict);
      expect((err as Conflict).reason).toBe("SUB_ORDER_STATUS_INVALID");
    }
    expect(await eventsOf(subOf.D)).toHaveLength(3);
  });

  it("M2: an unpaid card sub-order can be confirmed but not shipped (409 SUB_ORDER_NOT_PAID)", async () => {
    await transition(supplierMember, { subOrderId: subOf.U, event: "confirm" });
    const err = await transition(supplierMember, {
      subOrderId: subOf.U,
      event: "ship",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Conflict);
    expect((err as Conflict).reason).toBe("SUB_ORDER_NOT_PAID");
    expect((await rowOf(subOf.U)).status).toBe("confirmed");
    expect((await eventsOf(subOf.U)).map((e) => e.toStatus)).toEqual([
      "confirmed",
    ]);
  });

  it("M2: a paid card sub-order ships, and the order stays paid after the recompute", async () => {
    await transition(supplierMember, { subOrderId: subOf.P, event: "ship" });
    const sub = await rowOf(subOf.P);
    expect(sub.status).toBe("shipped");
    expect(sub.orderPaymentStatus).toBe("paid");
    const order = await orderRow(orderOf.P);
    expect([order.status, order.paymentStatus]).toEqual([
      "in_progress",
      "paid",
    ]);
  });

  it("another supplier gets NotFound for a sub-order it does not own, and nothing changes", async () => {
    await expect(
      transition(otherSupplier, { subOrderId: subOf.C, event: "confirm" }),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      transition(otherSupplier, {
        subOrderId: randomUUID(),
        event: "confirm",
      }),
    ).rejects.toBeInstanceOf(NotFound);
    expect((await rowOf(subOf.C)).status).toBe("pending");
  });

  it("two confirms at the same time: exactly one wins, the other is 409, and there is one event", async () => {
    // Make the race certain: the owner holds the row lock, so BOTH confirms read `pending` and then wait at their
    // UPDATE; only when both are waiting is the lock released. Without the `WHERE status = <read status>` guard the
    // second UPDATE would run too and write a second event.
    const holder = await ownerPool.connect();
    try {
      await holder.query("begin");
      await holder.query("select 1 from sub_orders where id = $1 for update", [
        subOf.C,
      ]);
      const { rows } = await holder.query<{ pid: number }>(
        "select pg_backend_pid() as pid",
      );
      const clicks = Promise.allSettled([
        transition(supplierMember, { subOrderId: subOf.C, event: "confirm" }),
        transition(supplierMember, { subOrderId: subOf.C, event: "confirm" }),
      ]);
      await waitForWaiters(rows[0]!.pid, 2);
      await holder.query("commit");
      const results = await clicks;
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = results.find((r) => r.status === "rejected");
      expect(lost?.reason).toBeInstanceOf(Conflict);
      expect((lost?.reason as Conflict).reason).toBe(
        "SUB_ORDER_STATUS_INVALID",
      );
      expect(await eventsOf(subOf.C)).toHaveLength(1);
    } finally {
      await holder.query("rollback").catch(() => undefined);
      holder.release();
    }
  });

  it("the buyer cannot cancel a confirmed sub-order: 409 (it can read it), not 404", async () => {
    const err = await transition(buyerOwner, {
      subOrderId: subOf.K,
      event: "cancel",
      reason: "Ne treba nam više",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Conflict);
    expect((err as Conflict).reason).toBe("SUB_ORDER_STATUS_INVALID");
  });

  it("a legal cancellation is refused for now (reversals come with D12-B1 part 2) and changes nothing", async () => {
    await expect(
      transition(supplierMember, {
        subOrderId: subOf.K,
        event: "cancel",
        reason: "Nema na stanju",
      }),
    ).rejects.toBeInstanceOf(Conflict);
    expect((await rowOf(subOf.K)).status).toBe("confirmed");
    expect(await eventsOf(subOf.K)).toHaveLength(0);
  });

  it("every successful change wrote exactly one event, every refused one none", async () => {
    const res = await owner.execute<{ n: string }>(
      sql`select count(*)::int as n from sub_order_events where sub_order_id in ${subIds}`,
    );
    // D: 3 · U: 1 · P: 1 · C: 1 · K: 0
    expect(Number(res.rows[0]!.n)).toBe(6);
  });
});
