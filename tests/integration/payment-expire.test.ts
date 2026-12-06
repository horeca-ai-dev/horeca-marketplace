/**
 * The payment expiry job (D15-B0) against a real Postgres (worker login, RLS on) with a FAKE gateway: each test says
 * what the gateway answers for which payment. The orders are fixtures written by the owner as the checkout would have
 * written them — one card sub-order of Alfa (sale + commission in the ledger), sometimes a direct one of Beta
 * (commission only) — placed DUE (31 minutes ago) or FRESH (29 minutes ago). Every run is limited to the test's own
 * orders (`orderIds`), so other suites' orders are never touched.
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { stopWebBoss } from "@/server/jobs/boss";
import {
  PAYMENT_EXPIRY_MINUTES,
  processPaymentExpire,
} from "@/server/jobs/payment-expire";
import {
  GatewayError,
  type ProviderPayment,
} from "@/server/payments/gateway-client";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  orgProfiles,
  orders,
  subOrders,
  subOrderEvents,
  ledgerEntries,
  payments,
} = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_peB_${run}`;
const alfa = `t_peAlfa_${run}`; // card (platform) sub-orders
const beta = `t_peBeta_${run}`; // direct sub-orders
const orgIds = [buyer, alfa, beta];
const userId = `u_${buyer}`;

const NOW = new Date();
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const DUE = minutesAgo(PAYMENT_EXPIRY_MINUTES + 1);
const FRESH = minutesAgo(PAYMENT_EXPIRY_MINUTES - 1);
const CARD_GROSS = 1210;

let counter = 0;
type Placed = { orderId: string; card: string; direct?: string };

/** One order: a card sub-order of Alfa (+ optionally a direct one of Beta), with the checkout's ledger entries. */
async function placeOrder(placedAt: Date, withDirect = false): Promise<Placed> {
  counter += 1;
  const [order] = await owner
    .insert(orders)
    .values({
      number: `T-${run}-${counter}`,
      buyerOrgId: buyer,
      placedByUserId: userId,
      idempotencyKey: randomUUID(),
      requestHash: "h",
      buyerSnapshot: {},
      deliverySnapshot: {},
      netCents: 2000,
      vatCents: 420,
      grossCents: 2420,
      paymentStatus: "unpaid",
      placedAt,
    })
    .returning({ id: orders.id });
  const sub = async (
    n: number,
    supplierOrgId: string,
    mode: "platform" | "direct",
  ) => {
    const [row] = await owner
      .insert(subOrders)
      .values({
        orderId: order!.id,
        number: `T-${run}-${counter}-${n}`,
        buyerOrgId: buyer,
        supplierOrgId,
        mode,
        orderPaymentStatus: mode === "platform" ? "unpaid" : "not_applicable",
        buyerSnapshot: {},
        deliverySnapshot: {},
        netCents: 1000,
        vatCents: 210,
        grossCents: CARD_GROSS,
        commissionBps: 800,
        commissionCents: 80,
      })
      .returning({ id: subOrders.id });
    await owner.insert(ledgerEntries).values([
      ...(mode === "platform"
        ? [
            {
              supplierOrgId,
              subOrderId: row!.id,
              type: "sale" as const,
              amountCents: CARD_GROSS,
              description: "Prodaja",
            },
          ]
        : []),
      {
        supplierOrgId,
        subOrderId: row!.id,
        type: "commission" as const,
        amountCents: -80,
        description: "Provizija",
      },
    ]);
    return row!.id;
  };
  const card = await sub(1, alfa, "platform");
  const direct = withDirect ? await sub(2, beta, "direct") : undefined;
  return { orderId: order!.id, card, direct };
}

/** A card payment attempt; `providerRef` = it reached the gateway. */
async function attempt(
  orderId: string,
  status: "created" | "pending" | "failed",
  providerRef: string | null,
): Promise<string> {
  const [row] = await owner
    .insert(payments)
    .values({
      orderId,
      buyerOrgId: buyer,
      idempotencyKey: randomUUID(),
      amountCents: CARD_GROSS,
      status,
      providerRef,
    })
    .returning({ id: payments.id });
  return row!.id;
}

const gatewayPayment = (
  id: string,
  reference: string,
  status: ProviderPayment["status"],
): ProviderPayment => ({
  id,
  status,
  amountCents: CARD_GROSS,
  currency: "EUR",
  reference,
  hostedUrl: `http://127.0.0.1/gateway/pay/${id}`,
  failureCode: null,
  refundedCents: 0,
  refunds: [],
});

/** A fake gateway: `answers[providerRef]` is a payment, `null` (unknown) or an Error (no answer). */
function fakeGateway(answers: Record<string, ProviderPayment | null | Error>) {
  return {
    getPayment: vi.fn(async (id: string) => {
      const answer = answers[id];
      if (answer instanceof Error) throw answer;
      return answer ?? null;
    }),
  };
}

const subRow = async (id: string) =>
  (await owner.select().from(subOrders).where(eq(subOrders.id, id)))[0]!;
const orderRow = async (id: string) =>
  (await owner.select().from(orders).where(eq(orders.id, id)))[0]!;
const paymentRow = async (id: string) =>
  (await owner.select().from(payments).where(eq(payments.id, id)))[0]!;
const eventsOf = (id: string) =>
  owner.select().from(subOrderEvents).where(eq(subOrderEvents.subOrderId, id));
const ledgerOf = (id: string) =>
  owner.select().from(ledgerEntries).where(eq(ledgerEntries.subOrderId, id));
const ledgerSum = async (id: string) =>
  (await ledgerOf(id)).reduce((sum, e) => sum + e.amountCents, 0);
const jobs = async (name: string, field: string, value: string) =>
  (
    await owner.execute<{ data: Record<string, unknown> }>(
      sql`select data from pgboss.job where name = ${name} and data->>${field} = ${value}`,
    )
  ).rows;
const receiptsOf = async (orderId: string) =>
  (
    await owner.execute<{ n: string }>(
      sql`select count(*) as n from order_payments where order_id = ${orderId} and type = 'receipt'`,
    )
  ).rows[0]!.n;

beforeAll(async () => {
  await owner
    .insert(schema.user)
    .values({ id: userId, name: userId, email: `${userId}@example.test` });
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: NOW })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: "approved" as const,
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
  const mine = sql`select id from orders where buyer_org_id in (${ids})`;
  const subs = sql`select id from sub_orders where buyer_org_id in (${ids})`;
  await owner.execute(
    sql`delete from pgboss.job where (name = 'email.send' and (data->>'id' in (select id::text from sub_order_events where sub_order_id in (${subs})) or data->>'id' in (select id::text from sub_orders where buyer_org_id in (${ids}))))
        or (name = 'supplier.submit' and data->>'subOrderId' in (select id::text from sub_orders where buyer_org_id in (${ids})))
        or (name = 'payment.refund' and data->>'orderId' in (select id::text from orders where buyer_org_id in (${ids})))`,
  );
  await owner.execute(
    sql`delete from audit_log where entity_type = 'payment' and entity_id in (select id::text from payments where order_id in (${mine}))`,
  );
  await owner.execute(
    sql`delete from sub_order_events where sub_order_id in (${subs})`,
  );
  await owner.execute(
    sql`delete from ledger_entries where sub_order_id in (${subs})`,
  );
  await owner.execute(
    sql`delete from order_payments where buyer_org_id in (${ids})`,
  );
  await owner.execute(sql`delete from payments where buyer_org_id in (${ids})`);
  await owner.execute(
    sql`delete from sub_orders where buyer_org_id in (${ids})`,
  );
  await owner.execute(sql`delete from orders where buyer_org_id in (${ids})`);
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(eq(schema.user.id, userId));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

describe("payment.expire", () => {
  it("a due card part the gateway still waits for is cancelled (reversals, event, e-mail); the direct part stays", async () => {
    const placed = await placeOrder(DUE, true);
    const paymentId = await attempt(placed.orderId, "pending", `pay_w${run}`);
    const gateway = fakeGateway({
      [`pay_w${run}`]: gatewayPayment(
        `pay_w${run}`,
        paymentId,
        "requires_card",
      ),
    });

    const result = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [placed.orderId],
    });

    expect(result.expired).toBe(1);
    expect(gateway.getPayment).toHaveBeenCalledWith(`pay_w${run}`);
    expect(await subRow(placed.card)).toMatchObject({
      status: "cancelled",
      cancelReason: "payment_expired",
      cancelledByUserId: null,
    });
    expect(await ledgerSum(placed.card)).toBe(0);
    const [event] = await eventsOf(placed.card);
    expect(event).toMatchObject({ toStatus: "cancelled", actorUserId: null });
    expect(await jobs("email.send", "id", String(event!.id))).toHaveLength(1);
    expect((await paymentRow(paymentId)).status).toBe("expired");
    expect((await orderRow(placed.orderId)).paymentStatus).not.toBe("unpaid");

    // The direct part of the same order is not the job's business.
    expect((await subRow(placed.direct!)).status).toBe("pending");
    expect(await ledgerSum(placed.direct!)).toBe(-80);
    expect(await eventsOf(placed.direct!)).toHaveLength(0);
  });

  it("a second run finds nothing to do: no new event, no new ledger entry, the gateway is not asked", async () => {
    const placed = await placeOrder(DUE);
    await processPaymentExpire({
      provider: fakeGateway({}),
      now: NOW,
      orderIds: [placed.orderId],
    });
    expect((await subRow(placed.card)).status).toBe("cancelled");
    const entries = (await ledgerOf(placed.card)).length;

    const gateway = fakeGateway({});
    const again = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [placed.orderId],
    });
    expect(Object.values(again).every((n) => n === 0)).toBe(true);
    expect(gateway.getPayment).not.toHaveBeenCalled();
    expect(await eventsOf(placed.card)).toHaveLength(1);
    expect(await ledgerOf(placed.card)).toHaveLength(entries);
  });

  it("a late success: the gateway took the money → booked as a payment event would, nothing cancelled, sent to the supplier", async () => {
    const placed = await placeOrder(DUE);
    const paymentId = await attempt(placed.orderId, "pending", `pay_s${run}`);
    const gateway = fakeGateway({
      [`pay_s${run}`]: gatewayPayment(`pay_s${run}`, paymentId, "succeeded"),
    });

    const result = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [placed.orderId],
    });

    expect(result).toMatchObject({ paid_late: 1, expired: 0 });
    expect((await subRow(placed.card)).status).toBe("pending");
    expect(await eventsOf(placed.card)).toHaveLength(0);
    expect(await ledgerSum(placed.card)).toBe(CARD_GROSS - 80);
    expect((await paymentRow(paymentId)).status).toBe("succeeded");
    expect(await receiptsOf(placed.orderId)).toBe("1");
    expect((await orderRow(placed.orderId)).paymentStatus).toBe("paid");
    expect(
      await jobs("supplier.submit", "subOrderId", placed.card),
    ).toHaveLength(1);
  });

  it("an order placed less than 30 minutes ago is not touched, and the gateway is not asked", async () => {
    const placed = await placeOrder(FRESH);
    await attempt(placed.orderId, "pending", `pay_f${run}`);
    const gateway = fakeGateway({});

    const result = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [placed.orderId],
    });

    expect(Object.values(result).every((n) => n === 0)).toBe(true);
    expect(gateway.getPayment).not.toHaveBeenCalled();
    expect((await subRow(placed.card)).status).toBe("pending");
  });

  it("the gateway does not answer for one order: it waits for the next run; another due order is still cancelled", async () => {
    const silent = await placeOrder(DUE);
    await attempt(silent.orderId, "pending", `pay_x${run}`);
    const other = await placeOrder(DUE);
    const gateway = fakeGateway({
      [`pay_x${run}`]: new GatewayError("timeout"),
    });

    const result = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [silent.orderId, other.orderId],
    });

    expect(result).toMatchObject({ gateway_unanswered: 1, expired: 1 });
    expect((await subRow(silent.card)).status).toBe("pending");
    expect(await ledgerSum(silent.card)).toBe(CARD_GROSS - 80);
    expect((await subRow(other.card)).status).toBe("cancelled");
  });

  it("no attempt reached the gateway (never sent there, or the card was declined): cancelled without asking it", async () => {
    const placed = await placeOrder(DUE);
    const declined = await attempt(placed.orderId, "failed", `pay_d${run}`);
    const unsent = await attempt(placed.orderId, "created", null);
    const gateway = fakeGateway({});

    const result = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [placed.orderId],
    });

    expect(result.expired).toBe(1);
    expect(gateway.getPayment).not.toHaveBeenCalled();
    expect((await subRow(placed.card)).status).toBe("cancelled");
    expect((await paymentRow(declined)).status).toBe("failed");
    expect((await paymentRow(unsent)).status).toBe("expired");
  });

  it("a new attempt appears while the gateway is asked (the buyer pressed „Platite“ again): nothing cancelled this run", async () => {
    const placed = await placeOrder(DUE);
    const first = await attempt(placed.orderId, "pending", `pay_n1${run}`);
    const gateway = {
      getPayment: vi.fn(async (id: string) => {
        await attempt(placed.orderId, "pending", `pay_n2${run}`);
        return gatewayPayment(id, first, "requires_card");
      }),
    };

    const result = await processPaymentExpire({
      provider: gateway,
      now: NOW,
      orderIds: [placed.orderId],
    });

    expect(result).toMatchObject({ new_attempt: 1, expired: 0 });
    expect((await subRow(placed.card)).status).toBe("pending");
  });
});
