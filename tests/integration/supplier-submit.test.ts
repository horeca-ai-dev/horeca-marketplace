/**
 * The supplier submission job (D9-B1d) against a real Postgres (worker login, RLS on) and the REAL mock supplier API.
 * The sub-orders are fixtures written by the owner, in the states the job must tell apart. A rejection cancels the
 * sub-order (D12-B1 part 4b): its reversals, event, status e-mail (read back from Mailpit) and, when paid, the refund job.
 *
 *   Alfa  (API up):   AL-1 100 in stock
 *   Omega (API up):   OM-1 1 in stock — an order of 3 is rejected
 *   Delta (API down): DE-1
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import { createMockServer } from "@/mock-services/http";
import { createStockStore } from "@/mock-services/stock-store";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { stopWebBoss } from "@/server/jobs/boss";
import { processEmailSend } from "@/server/jobs/email-send";
import { processSupplierSubmit } from "@/server/jobs/supplier-submit";
import { createLogger } from "@/server/logger";
import { SupplierApiError } from "@/server/suppliers/stock-api";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  products,
  orgProfiles,
  categories,
  orders,
  subOrders,
  orderLines,
  subOrderEvents,
  ledgerEntries,
  payments,
  orderPayments,
} = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_ssB_${run}`;
const alfa = `t_ssAlfa_${run}`;
const omega = `t_ssOmega_${run}`;
const delta = `t_ssDelta_${run}`;
const suppliers = [alfa, omega, delta];
const orgIds = [buyer, ...suppliers];
const userId = `u_${buyer}`;
const sku = (label: string) => `${label}-${run}`;

const KEY = `submit-test-key-${run}`;
const behaviour = { [delta]: { mode: "down" as const } };
const store = createStockStore({
  seed: {
    [alfa]: [{ sku: sku("AL-1"), startingQty: 100 }],
    [omega]: [{ sku: sku("OM-1"), startingQty: 1 }],
  },
  defaultQty: 100,
  behaviour,
});
const mock = createMockServer({
  supplierApiKey: KEY,
  behaviour,
  store,
  log: createLogger({
    level: "error",
    destination: new Writable({ write: (_c, _e, done) => done() }),
  }),
});

const productOf: Record<string, string> = {};
const supplierOfLabel: Record<string, string> = {
  "AL-1": alfa,
  "OM-1": omega,
  "DE-1": delta,
};
let counter = 0;

type Fixture = {
  label: "AL-1" | "OM-1" | "DE-1";
  qty: number;
  mode?: "direct" | "platform";
  status?: "pending" | "confirmed" | "shipped" | "cancelled";
  submission?: "pending" | "accepted";
  paid?: "unpaid" | "paid";
  /** The checkout's ledger entries (platform: sale + commission; direct: commission). */
  ledger?: boolean;
  /** The card money arrived: a succeeded payment with its receipt (for `paid`). */
  receipt?: boolean;
};

const orderOfSub: Record<string, string> = {};

/** One order with one sub-order of one line, as the checkout would have written it. */
async function subOrderFor(f: Fixture): Promise<string> {
  counter += 1;
  const supplierOrgId = supplierOfLabel[f.label]!;
  const net = 1000 * f.qty;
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
      netCents: net,
      vatCents: 0,
      grossCents: net,
    })
    .returning({ id: orders.id });
  const [sub] = await owner
    .insert(subOrders)
    .values({
      orderId: order!.id,
      number: `T-${run}-${counter}-1`,
      buyerOrgId: buyer,
      supplierOrgId,
      mode: f.mode ?? "direct",
      status: f.status ?? "pending",
      cancelReason: f.status === "cancelled" ? "test" : null,
      supplierSubmission: f.submission ?? "pending",
      orderPaymentStatus: f.paid ?? "unpaid",
      buyerSnapshot: {},
      deliverySnapshot: {},
      netCents: net,
      vatCents: 0,
      grossCents: net,
      commissionBps: 800,
      commissionCents: net * 0.08,
    })
    .returning({ id: subOrders.id });
  await owner.insert(orderLines).values({
    subOrderId: sub!.id,
    buyerOrgId: buyer,
    supplierOrgId,
    productId: productOf[f.label]!,
    position: 1,
    sku: sku(f.label),
    name: f.label,
    unit: "piece",
    unitPriceCents: 1000,
    quantity: f.qty,
    vatRateBps: 0,
    lineNetCents: net,
    lineVatCents: 0,
    lineGrossCents: net,
  });
  if (f.ledger) {
    const commission = net * 0.08;
    await owner.insert(ledgerEntries).values([
      ...((f.mode ?? "direct") === "platform"
        ? [
            {
              supplierOrgId,
              subOrderId: sub!.id,
              type: "sale" as const,
              amountCents: net,
              description: "Prodaja",
            },
          ]
        : []),
      {
        supplierOrgId,
        subOrderId: sub!.id,
        type: "commission" as const,
        amountCents: -commission,
        description: "Provizija",
      },
    ]);
  }
  if (f.receipt) {
    const [payment] = await owner
      .insert(payments)
      .values({
        orderId: order!.id,
        buyerOrgId: buyer,
        idempotencyKey: randomUUID(),
        amountCents: net,
        status: "succeeded",
        providerRef: `pay_t${run}${counter}`,
      })
      .returning({ id: payments.id });
    await owner.insert(orderPayments).values({
      orderId: order!.id,
      buyerOrgId: buyer,
      type: "receipt",
      amountCents: net,
      paymentId: payment!.id,
    });
  }
  orderOfSub[sub!.id] = order!.id;
  return sub!.id;
}

const subRow = async (id: string) =>
  (await owner.select().from(subOrders).where(eq(subOrders.id, id)))[0]!;
const eventsOf = (id: string) =>
  owner.select().from(subOrderEvents).where(eq(subOrderEvents.subOrderId, id));
const ledgerSum = async (id: string) =>
  Number(
    (
      await owner.execute<{ s: string }>(
        sql`select coalesce(sum(amount_cents), 0)::bigint as s from ledger_entries where sub_order_id = ${id}`,
      )
    ).rows[0]!.s,
  );
const jobs = async (name: string, field: string, value: string) =>
  (
    await owner.execute<{ data: Record<string, unknown> }>(
      sql`select data from pgboss.job where name = ${name} and data->>${field} = ${value}`,
    )
  ).rows.map((r) => r.data);
const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
const mailIds: string[] = [];
/** The mails to a company about one sub-order (its number is in every subject). */
const mailsAbout = async (orgId: string, number: string) => {
  const query = encodeURIComponent(
    `to:"${orgId}@example.test" subject:"${number}"`,
  );
  const found = (await (
    await fetch(`${mailpitApi}/search?query=${query}`)
  ).json()) as { messages: { ID: string }[] };
  const texts: string[] = [];
  for (const { ID } of found.messages) {
    mailIds.push(ID);
    const full = (await (
      await fetch(`${mailpitApi}/message/${ID}`)
    ).json()) as { Text: string };
    texts.push(full.Text);
  }
  return texts;
};

const submissionOf = async (id: string) =>
  (
    await owner
      .select({ s: subOrders.supplierSubmission })
      .from(subOrders)
      .where(eq(subOrders.id, id))
  )[0]!.s;
const stockOf = (label: string) =>
  store.read(supplierOfLabel[label]!, [sku(label)])[0]!.available;

beforeAll(async () => {
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  vi.stubEnv(
    "SUPPLIER_API_URL",
    `http://127.0.0.1:${(mock.address() as AddressInfo).port}`,
  );
  vi.stubEnv("SUPPLIER_API_KEY", KEY);

  const now = new Date();
  await owner
    .insert(schema.user)
    .values({ id: userId, name: userId, email: `${userId}@example.test` });
  // The organization slug is the supplier's external code at its API.
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: suppliers.includes(id) ? ("supplier" as const) : ("buyer" as const),
      status: "approved" as const,
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  const [category] = await owner
    .insert(categories)
    .values({ path: `tss_${run}`, slug: `tss-${run}`, name: "Kat", depth: 1 })
    .returning({ id: categories.id });
  for (const label of Object.keys(supplierOfLabel)) {
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId: supplierOfLabel[label]!,
        categoryId: category!.id,
        sku: sku(label),
        name: label,
        basePriceCents: 1000,
        vatRateBps: 0,
        status: "active",
      })
      .returning({ id: products.id });
    productOf[label] = row!.id;
  }
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
  const subs = sql`select id from sub_orders where buyer_org_id in (${ids})`;
  await owner.execute(
    sql`delete from pgboss.job where (name = 'email.send' and data->>'id' in (select id::text from sub_order_events where sub_order_id in (${subs})))
        or (name = 'payment.refund' and data->>'orderId' in (select id::text from orders where buyer_org_id in (${ids})))`,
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
  if (mailIds.length > 0) {
    await fetch(`${mailpitApi}/messages`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ IDs: [...new Set(mailIds)] }),
    });
  }
  await owner.execute(
    sql`delete from order_lines where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from sub_orders where buyer_org_id in (${ids})`,
  );
  await owner.execute(sql`delete from orders where buyer_org_id in (${ids})`);
  await owner.execute(
    sql`delete from products where supplier_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tss_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(eq(schema.user.id, userId));
  vi.unstubAllEnvs();
  await new Promise((resolve) => mock.close(resolve));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

describe("supplier.submit", () => {
  it("a direct sub-order is sent: the supplier accepts, stock is taken once, a repeated job sends nothing", async () => {
    const id = await subOrderFor({ label: "AL-1", qty: 2 });
    await processSupplierSubmit({ subOrderId: id });
    expect(await submissionOf(id)).toBe("accepted");
    expect(stockOf("AL-1")).toBe(98);

    await processSupplierSubmit({ subOrderId: id });
    expect(await submissionOf(id)).toBe("accepted");
    expect(stockOf("AL-1")).toBe(98);
  });

  it("an answered sub-order is never sent again — not even to a supplier that is down (it would throw)", async () => {
    const id = await subOrderFor({
      label: "DE-1",
      qty: 1,
      submission: "accepted",
    });
    await expect(
      processSupplierSubmit({ subOrderId: id }),
    ).resolves.toBeUndefined();
    expect(await submissionOf(id)).toBe("accepted");
  });

  it("the supplier rejects (not enough stock): `rejected` AND cancelled by the system — reversed, one event, one status e-mail; its stock untouched", async () => {
    const id = await subOrderFor({ label: "OM-1", qty: 3, ledger: true });
    await processSupplierSubmit({ subOrderId: id });
    const sub = await subRow(id);
    expect([
      sub.supplierSubmission,
      sub.status,
      sub.cancelReason,
      sub.cancelledByUserId,
    ]).toEqual(["rejected", "cancelled", "supplier_rejected", null]);
    expect(stockOf("OM-1")).toBe(1);
    expect(await ledgerSum(id)).toBe(0);
    const events = await eventsOf(id);
    expect(events).toEqual([
      expect.objectContaining({
        fromStatus: "pending",
        toStatus: "cancelled",
        actorUserId: null,
        note: "supplier_rejected",
      }),
    ]);
    expect(await jobs("email.send", "id", String(events[0]!.id))).toEqual([
      { template: "sub-order-status-changed", id: String(events[0]!.id) },
    ]);
    // A direct sub-order: no card money, nothing to refund.
    expect(await jobs("payment.refund", "orderId", orderOfSub[id]!)).toEqual(
      [],
    );

    // The same job again (a retry): already answered — nothing sent, nothing cancelled twice.
    await processSupplierSubmit({ subOrderId: id });
    expect(await eventsOf(id)).toHaveLength(1);
    expect(stockOf("OM-1")).toBe(1);
  });

  it("a rejected PAID card part: cancelled, the order owes the card money back (`refund_due` + the refund job); both sides are told, the buyer with the refund", async () => {
    const id = await subOrderFor({
      label: "OM-1",
      qty: 2,
      mode: "platform",
      paid: "paid",
      ledger: true,
      receipt: true,
    });
    await processSupplierSubmit({ subOrderId: id });
    const sub = await subRow(id);
    expect([sub.status, sub.orderPaymentStatus]).toEqual([
      "cancelled",
      "refund_due",
    ]);
    expect(await ledgerSum(id)).toBe(0);
    expect(await jobs("payment.refund", "orderId", orderOfSub[id]!)).toEqual([
      { orderId: orderOfSub[id]! },
    ]);

    const [event] = await eventsOf(id);
    await processEmailSend({
      template: "sub-order-status-changed",
      id: String(event!.id),
    });
    const [toBuyer, ...moreToBuyer] = await mailsAbout(buyer, sub.number);
    expect(moreToBuyer).toEqual([]);
    for (const piece of [
      "automatski je otkazan",
      "Dobavljač nije prihvatio porudžbinu.",
      "Iznos od 20,00\u00a0€ biće vraćen na karticu kojom ste platili.",
    ]) {
      expect(toBuyer).toContain(piece);
    }
    const [toSupplier, ...moreToSupplier] = await mailsAbout(omega, sub.number);
    expect(moreToSupplier).toEqual([]);
    expect(toSupplier).toContain("automatski je otkazana");
    expect(toSupplier).not.toContain("20,00");
  });

  it("a rejection of a sub-order the supplier confirmed meanwhile still cancels it", async () => {
    const id = await subOrderFor({
      label: "OM-1",
      qty: 4,
      status: "confirmed",
      ledger: true,
    });
    await processSupplierSubmit({ subOrderId: id });
    expect((await subRow(id)).status).toBe("cancelled");
    expect((await eventsOf(id))[0]).toMatchObject({
      fromStatus: "confirmed",
      toStatus: "cancelled",
    });
  });

  it("a rejection of a sub-order already shipped: recorded as `rejected`, nothing cancelled, no e-mail", async () => {
    const id = await subOrderFor({ label: "OM-1", qty: 5, status: "shipped" });
    await processSupplierSubmit({ subOrderId: id });
    const sub = await subRow(id);
    expect([sub.supplierSubmission, sub.status]).toEqual([
      "rejected",
      "shipped",
    ]);
    expect(await eventsOf(id)).toEqual([]);
  });

  it("no answer: the job fails so pg-boss retries (still `pending`); the LAST attempt marks it `failed`", async () => {
    const id = await subOrderFor({ label: "DE-1", qty: 1 });
    await expect(
      processSupplierSubmit({ subOrderId: id }),
    ).rejects.toBeInstanceOf(SupplierApiError);
    expect(await submissionOf(id)).toBe("pending");
    await expect(
      processSupplierSubmit({ subOrderId: id }, { isLastAttempt: true }),
    ).rejects.toBeInstanceOf(SupplierApiError);
    expect(await submissionOf(id)).toBe("failed");
  });

  it("a platform sub-order is sent only once the order is paid", async () => {
    const unpaid = await subOrderFor({
      label: "AL-1",
      qty: 1,
      mode: "platform",
    });
    await processSupplierSubmit({ subOrderId: unpaid });
    expect(await submissionOf(unpaid)).toBe("pending");
    expect(stockOf("AL-1")).toBe(98);

    const paid = await subOrderFor({
      label: "AL-1",
      qty: 1,
      mode: "platform",
      paid: "paid",
    });
    await processSupplierSubmit({ subOrderId: paid });
    expect(await submissionOf(paid)).toBe("accepted");
    expect(stockOf("AL-1")).toBe(97);
  });

  it("a cancelled sub-order and an unknown id: nothing is sent, nothing fails", async () => {
    const id = await subOrderFor({
      label: "AL-1",
      qty: 1,
      status: "cancelled",
    });
    await processSupplierSubmit({ subOrderId: id });
    expect(await submissionOf(id)).toBe("pending");
    expect(stockOf("AL-1")).toBe(97);
    await expect(
      processSupplierSubmit({ subOrderId: randomUUID() }),
    ).resolves.toBeUndefined();
  });
});
