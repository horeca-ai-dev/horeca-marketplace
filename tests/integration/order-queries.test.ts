/**
 * The order queries (D10-B1b) against a real Postgres with RLS on: who reads which order and sub-order, what a
 * supplier never gets, the sub-order order (-2 before -10), paging and filters, the supplier's name after a
 * suspension (migration 0010).
 *
 * The orders are inserted directly as the owner (the checkout itself is tested in place-order.test.ts): a read test
 * needs exact numbers, times and statuses. Their lines are `price_source = 'rfq'` lines without a product, which the
 * table allows — the queries never read `products` anyway (rule 8), so no catalogue is needed here.
 *
 *   buyer A  ORD-…A1 (placed +2 h): -2 Alfa platform (2 lines) · -10 Beta direct (1 line) · pro-forma for the card part
 *            ORD-…A2 (placed +3 h, completed): -1 Alfa direct · no pro-forma
 *   buyer B  ORD-…B1 (placed +1 h): -1 Alfa platform, paid
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { BuyerSnapshot, DeliverySnapshot } from "@/lib/schemas/proforma";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  getOrder,
  getSubOrder,
  listOrders,
  listSubOrders,
} from "@/server/domain/orders";
import { outcomeOf } from "@/server/domain/testing/authz-harness";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  orgProfiles,
  orders,
  subOrders,
  orderLines,
  subOrderEvents,
  proformaInvoices,
} = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_oqA_${run}`;
const buyerB = `t_oqB_${run}`;
const alfa = `t_oqAlfa_${run}`;
const beta = `t_oqBeta_${run}`;
const orgIds = [buyerA, buyerB, alfa, beta];
const NAMES: Record<string, string> = {
  [buyerA]: "Hotel Čaplja d.o.o.",
  [buyerB]: "Kafe Luna d.o.o.",
  [alfa]: "Alfa d.o.o.",
  [beta]: "Beta d.o.o.",
};

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aOwner = actor(buyerA, "buyer");
const aMember = actor(buyerA, "buyer", "member");
const bOwner = actor(buyerB, "buyer");
const alfaMember = actor(alfa, "supplier", "member");
const betaOwner = actor(beta, "supplier");
const platform = actor(`t_oqP_${run}`, "platform");
const people = [aOwner, aMember, bOwner, alfaMember, betaOwner, platform];
const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

const snapshot = (org: string): BuyerSnapshot => ({
  legal_name: NAMES[org]!,
  tax_id: "02000001",
  vat_number: null,
  address_line: "Ulica 1",
  city: "Podgorica",
  postal_code: "81000",
  country: "ME",
});
const delivery: DeliverySnapshot = {
  label: "Kuhinja",
  address_line: "Obala 2",
  city: "Budva",
  postal_code: "85310",
  country: "ME",
  contact_name: "Ana",
  contact_phone: null,
};

const num = (tag: string) => `ORD-2026-T${run}${tag}`;
const id = {
  a1: randomUUID(),
  a2: randomUUID(),
  b1: randomUUID(),
  a1Alfa: randomUUID(),
  a1Beta: randomUUID(),
  a2Alfa: randomUUID(),
  b1Alfa: randomUUID(),
};

/** One line: `unit × qty`, VAT 21 %, amounts already "rounded" as checkout stores them. */
const line = (
  subOrderId: string,
  buyer: string,
  supplier: string,
  position: number,
  sku: string,
  unitPriceCents: number,
  quantity: number,
) => {
  const net = unitPriceCents * quantity;
  const vat = Math.round((net * 21) / 100);
  return {
    subOrderId,
    buyerOrgId: buyer,
    supplierOrgId: supplier,
    productId: null,
    priceSource: "rfq" as const,
    position,
    sku,
    name: `Artikal ${sku}`,
    unit: "piece",
    unitPriceCents,
    quantity,
    vatRateBps: 2100,
    lineNetCents: net,
    lineVatCents: vat,
    lineGrossCents: net + vat,
  };
};

beforeAll(async () => {
  const now = Date.now();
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
      createdAt: new Date(now),
    })),
  );
  await owner.insert(orgProfiles).values(
    orgIds.map((org) => ({
      organizationId: org,
      type:
        org === buyerA || org === buyerB
          ? ("buyer" as const)
          : ("supplier" as const),
      status: "approved" as const,
      legalName: NAMES[org]!,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${org.toLowerCase()}@example.test`,
    })),
  );

  const lines = [
    line(id.a1Alfa, buyerA, alfa, 1, `AL-1-${run}`, 1000, 3),
    line(id.a1Alfa, buyerA, alfa, 2, `AL-2-${run}`, 250, 4),
    line(id.a1Beta, buyerA, beta, 1, `BE-1-${run}`, 2500, 2),
    line(id.a2Alfa, buyerA, alfa, 1, `AL-3-${run}`, 500, 1),
    line(id.b1Alfa, buyerB, alfa, 1, `AL-4-${run}`, 700, 1),
  ];
  const sum = (subOrderId: string) => {
    const mine = lines.filter((l) => l.subOrderId === subOrderId);
    const net = mine.reduce((s, l) => s + l.lineNetCents, 0);
    const vat = mine.reduce((s, l) => s + l.lineVatCents, 0);
    return { netCents: net, vatCents: vat, grossCents: net + vat };
  };
  const total = (...subs: string[]) => {
    const parts = subs.map(sum);
    const net = parts.reduce((s, p) => s + p.netCents, 0);
    const vat = parts.reduce((s, p) => s + p.vatCents, 0);
    return { netCents: net, vatCents: vat, grossCents: net + vat };
  };
  const order = (
    orderId: string,
    buyer: string,
    tag: string,
    hoursAhead: number,
    subs: string[],
    status: "in_progress" | "completed",
    paymentStatus: "unpaid" | "paid" | "not_applicable",
  ) => ({
    id: orderId,
    number: num(tag),
    buyerOrgId: buyer,
    placedByUserId: actor(buyer, "buyer").userId,
    idempotencyKey: randomUUID(),
    requestHash: "test",
    buyerSnapshot: snapshot(buyer),
    deliverySnapshot: delivery,
    ...total(...subs),
    status,
    paymentStatus,
    // In the future: these three come first in the platform's list, whatever other tests placed "now".
    placedAt: new Date(now + hoursAhead * 3_600_000),
  });
  await owner
    .insert(orders)
    .values([
      order(
        id.a1,
        buyerA,
        "A1",
        2,
        [id.a1Alfa, id.a1Beta],
        "in_progress",
        "unpaid",
      ),
      order(id.a2, buyerA, "A2", 3, [id.a2Alfa], "completed", "not_applicable"),
      order(id.b1, buyerB, "B1", 1, [id.b1Alfa], "in_progress", "paid"),
    ]);
  const sub = (
    subOrderId: string,
    orderId: string,
    number: string,
    buyer: string,
    supplier: string,
    mode: "direct" | "platform",
    orderPaymentStatus: "unpaid" | "paid" | "not_applicable",
    status: "pending" | "confirmed" | "delivered" = "pending",
  ) => ({
    id: subOrderId,
    orderId,
    number,
    buyerOrgId: buyer,
    supplierOrgId: supplier,
    mode,
    status,
    orderPaymentStatus,
    buyerSnapshot: snapshot(buyer),
    deliverySnapshot: delivery,
    ...sum(subOrderId),
    commissionBps: 800,
    commissionCents: Math.round((sum(subOrderId).netCents * 8) / 100),
  });
  await owner
    .insert(subOrders)
    .values([
      sub(
        id.a1Alfa,
        id.a1,
        `${num("A1")}-2`,
        buyerA,
        alfa,
        "platform",
        "unpaid",
        "confirmed",
      ),
      sub(
        id.a1Beta,
        id.a1,
        `${num("A1")}-10`,
        buyerA,
        beta,
        "direct",
        "unpaid",
      ),
      sub(
        id.a2Alfa,
        id.a2,
        `${num("A2")}-1`,
        buyerA,
        alfa,
        "direct",
        "not_applicable",
        "delivered",
      ),
      sub(id.b1Alfa, id.b1, `${num("B1")}-1`, buyerB, alfa, "platform", "paid"),
    ]);
  await owner.insert(orderLines).values(lines);
  const at = (minutes: number) => new Date(now - minutes * 60_000);
  await owner.insert(subOrderEvents).values([
    {
      subOrderId: id.a1Alfa,
      buyerOrgId: buyerA,
      supplierOrgId: alfa,
      fromStatus: null,
      toStatus: "pending",
      actorUserId: aOwner.userId,
      actorOrgId: buyerA,
      createdAt: at(120),
    },
    {
      subOrderId: id.a1Alfa,
      buyerOrgId: buyerA,
      supplierOrgId: alfa,
      fromStatus: "pending",
      toStatus: "confirmed",
      actorUserId: alfaMember.userId,
      actorOrgId: alfa,
      note: "Stiže u petak",
      createdAt: at(60),
    },
    {
      subOrderId: id.a1Beta,
      buyerOrgId: buyerA,
      supplierOrgId: beta,
      fromStatus: null,
      toStatus: "pending",
      actorUserId: aOwner.userId,
      actorOrgId: buyerA,
      createdAt: at(120),
    },
    {
      subOrderId: id.a1Beta,
      buyerOrgId: buyerA,
      supplierOrgId: beta,
      fromStatus: "pending",
      toStatus: "pending",
      actorUserId: platform.userId,
      actorOrgId: platform.orgId,
      note: "Provjera",
      createdAt: at(30),
    },
    {
      subOrderId: id.a1Beta,
      buyerOrgId: buyerA,
      supplierOrgId: beta,
      fromStatus: "pending",
      toStatus: "pending",
      actorUserId: null,
      actorOrgId: null,
      createdAt: at(10),
    },
  ]);
  // Re-issued once (a cancellation does that, D12-B1): v1 superseded, v2 current.
  const proforma = {
    orderId: id.a1,
    buyerOrgId: buyerA,
    issuerSnapshot: {},
    buyerSnapshot: snapshot(buyerA),
    contentSnapshot: {},
    vatBreakdown: [],
    ...sum(id.a1Alfa),
    dueDate: "2026-12-09",
  };
  await owner.insert(proformaInvoices).values([
    {
      ...proforma,
      version: 1,
      status: "superseded" as const,
      number: `PF-2026-T${run}v1`,
      paymentReference: "2026000044",
    },
    {
      ...proforma,
      version: 2,
      number: `PF-2026-T${run}`,
      paymentReference: "2026000045",
    },
  ]);
});

afterAll(async () => {
  const subs = [id.a1Alfa, id.a1Beta, id.a2Alfa, id.b1Alfa];
  await owner
    .delete(subOrderEvents)
    .where(inArray(subOrderEvents.subOrderId, subs));
  await owner.delete(orderLines).where(inArray(orderLines.subOrderId, subs));
  await owner
    .delete(proformaInvoices)
    .where(inArray(proformaInvoices.orderId, [id.a1, id.a2, id.b1]));
  await owner.delete(subOrders).where(inArray(subOrders.id, subs));
  await owner.delete(orders).where(inArray(orders.id, [id.a1, id.a2, id.b1]));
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
  await ownerPool.end();
  await closeDb();
});

// ───────────────────────── buyer: orders ─────────────────────────

describe("listOrders: own orders only, newest first, paged and filtered", () => {
  it("buyer A (any member) sees its two orders, never B's; each with its sub-orders in number order", async () => {
    for (const who of [aOwner, aMember]) {
      const page = await as(who, (tx) => listOrders(tx, who));
      expect(page.total).toBe(2);
      expect(page.items.map((o) => o.number)).toEqual([num("A2"), num("A1")]);
      const a1 = page.items[1]!;
      expect(a1.buyerName).toBe(NAMES[buyerA]);
      expect([a1.status, a1.paymentStatus]).toEqual(["in_progress", "unpaid"]);
      expect(a1.subOrders).toEqual([
        {
          number: `${num("A1")}-2`,
          supplierName: "Alfa d.o.o.",
          mode: "platform",
          status: "confirmed",
        },
        {
          number: `${num("A1")}-10`,
          supplierName: "Beta d.o.o.",
          mode: "direct",
          status: "pending",
        },
      ]);
    }
  });

  it("paging and the status filter", async () => {
    const second = await as(aOwner, (tx) =>
      listOrders(tx, aOwner, { page: 2, pageSize: 1 }),
    );
    expect(second).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    expect(second.items.map((o) => o.number)).toEqual([num("A1")]);
    const done = await as(aOwner, (tx) =>
      listOrders(tx, aOwner, { status: "completed" }),
    );
    expect(done.items.map((o) => o.number)).toEqual([num("A2")]);
    expect(done.total).toBe(1);
  });

  it("the payment-status filter (the platform's list), alone and with the status", async () => {
    const ours = async (input: Parameters<typeof listOrders>[2]) =>
      (
        await as(platform, (tx) =>
          listOrders(tx, platform, { pageSize: 100, ...input }),
        )
      ).items
        .map((o) => o.number)
        .filter((n) => n.includes(`T${run}`));
    expect(await ours({ paymentStatus: "unpaid" })).toEqual([num("A1")]);
    expect(await ours({ paymentStatus: "paid" })).toEqual([num("B1")]);
    expect(await ours({ paymentStatus: "not_applicable" })).toEqual([
      num("A2"),
    ]);
    expect(
      await ours({ status: "completed", paymentStatus: "unpaid" }),
    ).toEqual([]);
    const own = await as(aOwner, (tx) =>
      listOrders(tx, aOwner, { paymentStatus: "paid" }),
    );
    expect(own.total).toBe(0);
  });

  it("buyer B sees only B1; the platform sees all three", async () => {
    const b = await as(bOwner, (tx) => listOrders(tx, bOwner));
    expect(b.items.map((o) => o.number)).toEqual([num("B1")]);
    const all = await as(platform, (tx) =>
      listOrders(tx, platform, { pageSize: 100 }),
    );
    const ours = all.items.filter((o) => o.number.includes(`T${run}`));
    expect(ours.map((o) => [o.number, o.buyerName])).toEqual([
      [num("A2"), NAMES[buyerA]],
      [num("A1"), NAMES[buyerA]],
      [num("B1"), NAMES[buyerB]],
    ]);
  });

  it("a supplier is refused (404): it never reads orders", async () => {
    expect(
      await outcomeOf(() => as(alfaMember, (tx) => listOrders(tx, alfaMember))),
    ).toBe("not_found");
    expect(
      await outcomeOf(() =>
        as(alfaMember, (tx) => getOrder(tx, alfaMember, { orderId: id.a1 })),
      ),
    ).toBe("not_found");
  });
});

describe("getOrder: the buyer's order page", () => {
  it("every sub-order (-2 before -10) with mode, payment, lines by position; card and direct parts; snapshots; pro-forma", async () => {
    const order = await as(aMember, (tx) =>
      getOrder(tx, aMember, { orderId: id.a1 }),
    );
    expect(order.number).toBe(num("A1"));
    expect(
      order.subOrders.map((s) => [
        s.number,
        s.supplierName,
        s.mode,
        s.paymentStatus,
      ]),
    ).toEqual([
      [`${num("A1")}-2`, "Alfa d.o.o.", "platform", "unpaid"],
      [`${num("A1")}-10`, "Beta d.o.o.", "direct", null],
    ]);
    const [alfaPart, betaPart] = order.subOrders;
    expect(alfaPart!.lines).toEqual([
      {
        sku: `AL-1-${run}`,
        name: `Artikal AL-1-${run}`,
        unit: "piece",
        quantity: 3,
        unitPriceCents: 1000,
        vatRateBps: 2100,
        netCents: 3000,
        vatCents: 630,
        grossCents: 3630,
      },
      expect.objectContaining({ sku: `AL-2-${run}`, quantity: 4 }),
    ]);
    expect(betaPart!.lines.map((l) => l.sku)).toEqual([`BE-1-${run}`]);
    // Card part = Alfa: 30.00 + 10.00 net, 21 % → 48.40; direct part = Beta: 50.00 + 10.50 → 60.50.
    expect([order.platformGrossCents, order.directGrossCents]).toEqual([
      4840, 6050,
    ]);
    expect(order.grossCents).toBe(4840 + 6050);
    expect(order.buyer).toEqual(snapshot(buyerA));
    expect(order.delivery).toEqual(delivery);
    expect(order.proforma).toEqual({
      id: expect.any(String),
      number: `PF-2026-T${run}`,
      issuedAt: expect.any(String),
      dueDate: "2026-12-09",
      grossCents: 4840,
      paymentReference: "2026000045",
      pdfReady: false,
    });
  });

  it("each sub-order's history, oldest first, by side — the buyer and the platform alike; none without events", async () => {
    for (const who of [aMember, platform]) {
      const order = await as(who, (tx) =>
        getOrder(tx, who, { orderId: id.a1 }),
      );
      const [alfaPart, betaPart] = order.subOrders;
      expect(
        alfaPart!.history.map((e) => [e.fromStatus, e.toStatus, e.by, e.note]),
      ).toEqual([
        [null, "pending", "buyer", null],
        ["pending", "confirmed", "supplier", "Stiže u petak"],
      ]);
      expect(betaPart!.history.map((e) => e.by)).toEqual([
        "buyer",
        "platform",
        "system",
      ]);
      // ISO times, oldest first.
      const times = betaPart!.history.map((e) => e.at);
      expect(times.every((t) => new Date(t).toISOString() === t)).toBe(true);
      expect([...times].sort()).toEqual(times);
      // Sides, never a person — and nothing beyond the contract (the buyer's org id is only read for the sides).
      expect(JSON.stringify(order.subOrders)).not.toContain(platform.userId);
      expect(Object.keys(alfaPart!).sort()).toEqual(
        [
          "id",
          "number",
          "supplierOrgId",
          "supplierName",
          "mode",
          "status",
          "paymentStatus",
          "cancelReason",
          "netCents",
          "vatCents",
          "grossCents",
          "lines",
          "history",
        ].sort(),
      );
    }
    const a2 = await as(aOwner, (tx) =>
      getOrder(tx, aOwner, { orderId: id.a2 }),
    );
    expect(a2.subOrders.map((s) => s.history)).toEqual([[]]);
  });

  it("a direct-only order has no pro-forma; the platform reads any order", async () => {
    const a2 = await as(aOwner, (tx) =>
      getOrder(tx, aOwner, { orderId: id.a2 }),
    );
    expect(a2.proforma).toBeNull();
    expect(a2.subOrders.map((s) => s.paymentStatus)).toEqual([null]);
    const b1 = await as(platform, (tx) =>
      getOrder(tx, platform, { orderId: id.b1 }),
    );
    expect(b1.subOrders.map((s) => s.paymentStatus)).toEqual(["paid"]);
  });

  it("another buyer's order, an unknown id or a malformed id: NotFound", async () => {
    for (const orderId of [id.b1, randomUUID(), "not-an-id"]) {
      expect(
        await outcomeOf(() =>
          as(aOwner, (tx) => getOrder(tx, aOwner, { orderId })),
        ),
      ).toBe("not_found");
    }
  });

  it("a supplier suspended after the order keeps its name on the buyer's page (migration 0010)", async () => {
    await owner
      .update(orgProfiles)
      .set({ status: "suspended" })
      .where(eq(orgProfiles.organizationId, beta));
    try {
      const order = await as(aOwner, (tx) =>
        getOrder(tx, aOwner, { orderId: id.a1 }),
      );
      expect(order.subOrders.map((s) => s.supplierName)).toEqual([
        "Alfa d.o.o.",
        "Beta d.o.o.",
      ]);
      const list = await as(aOwner, (tx) => listOrders(tx, aOwner));
      expect(list.items[1]!.subOrders).toHaveLength(2);
      // Buyer B has no sub-order with Beta: a suspended supplier stays hidden from it.
      const hidden = await as(bOwner, (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from org_profiles where organization_id = ${beta}`,
        ),
      );
      expect(hidden.rows[0]!.n).toBe(0);
    } finally {
      await owner
        .update(orgProfiles)
        .set({ status: "approved" })
        .where(eq(orgProfiles.organizationId, beta));
    }
  });
});

// ───────────────────────── sub-orders ─────────────────────────

describe("listSubOrders: each side its own", () => {
  it("supplier Alfa sees its three sub-orders (A1-2, A2-1, B1-1), never Beta's; 'order paid?' per mode", async () => {
    const page = await as(alfaMember, (tx) => listSubOrders(tx, alfaMember));
    expect(page.total).toBe(3);
    expect(
      page.items.map((s) => [
        s.number,
        s.buyerName,
        s.supplierName,
        s.mode,
        s.paymentStatus,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [`${num("A1")}-2`, NAMES[buyerA], "Alfa d.o.o.", "platform", "unpaid"],
        [`${num("A2")}-1`, NAMES[buyerA], "Alfa d.o.o.", "direct", null],
        [`${num("B1")}-1`, NAMES[buyerB], "Alfa d.o.o.", "platform", "paid"],
      ]),
    );
    expect(page.items.map((s) => s.supplierSubmission)).toEqual([
      "pending",
      "pending",
      "pending",
    ]);
  });

  it("pages: three pages of one, each a different sub-order, the total on every page", async () => {
    const pages = [];
    for (const page of [1, 2, 3]) {
      pages.push(
        await as(alfaMember, (tx) =>
          listSubOrders(tx, alfaMember, { page, pageSize: 1 }),
        ),
      );
    }
    expect(pages.map((p) => [p.page, p.total, p.items.length])).toEqual([
      [1, 3, 1],
      [2, 3, 1],
      [3, 3, 1],
    ]);
    expect(new Set(pages.map((p) => p.items[0]!.number)).size).toBe(3);
  });

  it("filters by mode and status", async () => {
    const direct = await as(alfaMember, (tx) =>
      listSubOrders(tx, alfaMember, { mode: "direct" }),
    );
    expect(direct.items.map((s) => s.number)).toEqual([`${num("A2")}-1`]);
    const confirmed = await as(alfaMember, (tx) =>
      listSubOrders(tx, alfaMember, { status: "confirmed" }),
    );
    expect(confirmed.items.map((s) => s.number)).toEqual([`${num("A1")}-2`]);
  });

  it("buyer A sees the sub-orders of its own orders only; supplier Beta only its one", async () => {
    const a = await as(aOwner, (tx) => listSubOrders(tx, aOwner));
    expect(a.items.map((s) => s.number).sort()).toEqual(
      [`${num("A1")}-10`, `${num("A1")}-2`, `${num("A2")}-1`].sort(),
    );
    const b = await as(betaOwner, (tx) => listSubOrders(tx, betaOwner));
    expect(b.items.map((s) => s.number)).toEqual([`${num("A1")}-10`]);
  });
});

describe("getSubOrder: the supplier's side panel", () => {
  it("its own lines, the buyer and the address, the history by side — and nothing of the order", async () => {
    const sub = await as(alfaMember, (tx) =>
      getSubOrder(tx, alfaMember, { subOrderId: id.a1Alfa }),
    );
    expect(Object.keys(sub).sort()).toEqual(
      [
        "id",
        "number",
        "createdAt",
        "buyerName",
        "supplierName",
        "mode",
        "status",
        "paymentStatus",
        "supplierSubmission",
        "grossCents",
        "netCents",
        "vatCents",
        "cancelReason",
        "buyer",
        "delivery",
        "lines",
        "history",
      ].sort(),
    );
    expect(sub.lines.map((l) => l.sku)).toEqual([`AL-1-${run}`, `AL-2-${run}`]);
    expect(sub.buyer).toEqual(snapshot(buyerA));
    expect(sub.delivery).toEqual(delivery);
    expect(
      sub.history.map((e) => [e.fromStatus, e.toStatus, e.by, e.note]),
    ).toEqual([
      [null, "pending", "buyer", null],
      ["pending", "confirmed", "supplier", "Stiže u petak"],
    ]);
  });

  it("the history names the platform and the worker as sides, never a person", async () => {
    const sub = await as(betaOwner, (tx) =>
      getSubOrder(tx, betaOwner, { subOrderId: id.a1Beta }),
    );
    expect(sub.history.map((e) => e.by)).toEqual([
      "buyer",
      "platform",
      "system",
    ]);
    expect(JSON.stringify(sub.history)).not.toContain(platform.userId);
  });

  it("another supplier's sub-order, another buyer's, an unknown or malformed id: NotFound", async () => {
    const cases: [Actor, string][] = [
      [alfaMember, id.a1Beta],
      [betaOwner, id.a1Alfa],
      [aOwner, id.b1Alfa],
      [bOwner, id.a1Alfa],
      [alfaMember, randomUUID()],
      [alfaMember, "not-an-id"],
    ];
    for (const [who, subOrderId] of cases) {
      expect(
        await outcomeOf(() =>
          as(who, (tx) => getSubOrder(tx, who, { subOrderId })),
        ),
      ).toBe("not_found");
    }
  });

  it("the queries state the actor's scope themselves — RLS is only the second line", async () => {
    // A transaction with the PLATFORM's RLS context (it sees every row) running a buyer's or a supplier's query:
    // what comes back is still only theirs, so the scope in the code holds on its own.
    const underPlatformRls = <T>(fn: (tx: Tx) => Promise<T>) =>
      withTx(platform, fn);
    const a = await underPlatformRls((tx) => listOrders(tx, aOwner));
    expect(a.items.map((o) => o.number)).toEqual([num("A2"), num("A1")]);
    expect(
      await outcomeOf(() =>
        underPlatformRls((tx) => getOrder(tx, aOwner, { orderId: id.b1 })),
      ),
    ).toBe("not_found");
    const beta = await underPlatformRls((tx) => listSubOrders(tx, betaOwner));
    expect(beta.items.map((s) => s.number)).toEqual([`${num("A1")}-10`]);
    const aSubs = await underPlatformRls((tx) => listSubOrders(tx, aOwner));
    expect(aSubs.total).toBe(3);
    for (const [who, subOrderId] of [
      [alfaMember, id.a1Beta],
      [aOwner, id.b1Alfa],
    ] as const) {
      expect(
        await outcomeOf(() =>
          underPlatformRls((tx) => getSubOrder(tx, who, { subOrderId })),
        ),
      ).toBe("not_found");
    }
  });

  it("the buyer and the platform may open a sub-order of the buyer's order", async () => {
    for (const who of [aMember, platform]) {
      const sub = await as(who, (tx) =>
        getSubOrder(tx, who, { subOrderId: id.a1Beta }),
      );
      expect([sub.number, sub.paymentStatus]).toEqual([
        `${num("A1")}-10`,
        null,
      ]);
    }
  });
});
