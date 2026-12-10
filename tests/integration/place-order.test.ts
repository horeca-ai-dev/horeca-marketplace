/**
 * placeOrder / createOrder (D9-B1c) and the checkout tests of D9-B2, against a real Postgres (RLS on), the REAL mock
 * supplier API and the cart services — as the buyer, the way the Server Action calls them. The order e-mails run the
 * real `email.send` processor and read Mailpit (docker compose: API on 8025).
 *
 *   Alfa  (API up, default commission 800 bps):  AL-1 10.00 € 21 % · AL-2 3.33 € 7 %
 *   Beta  (API up, override 650 bps):            BE-1 25.00 € 21 % — buyer A has an ACTIVE contract with Beta
 *   Delta (API down):                            DE-1 — never orderable
 *   Twin  (same tax ID as buyer A):              TW-1
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import fc from "fast-check";
import { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { env } from "@/env.core";
import type {
  CheckoutView,
  PlaceOrderInput,
  PlaceOrderResult,
  PlacedOrder,
  PurchaseMode,
} from "@/lib/schemas/checkout";
import type { ProformaContent } from "@/lib/schemas/proforma";
import { createGateway } from "@/mock-services/gateway-service";
import { TEST_CARDS } from "@/mock-services/gateway-types";
import { createMockServer } from "@/mock-services/http";
import { createStockStore } from "@/mock-services/stock-store";
import { getCheckout, placeOrder } from "@/server/checkout/checkout";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { addCartItem, getCart, updateCartItem } from "@/server/domain/cart";
import { createOrder } from "@/server/domain/create-order";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import { commissionCents, payableCents } from "@/server/domain/money";
import { createBuyerPrice, setPriceTiers } from "@/server/domain/prices";
import { outcomeOf } from "@/server/domain/testing/authz-harness";
import { closeEmail } from "@/server/email/send";
import { stopWebBoss } from "@/server/jobs/boss";
import { processEmailSend } from "@/server/jobs/email-send";
import { createLogger } from "@/server/logger";
import { processPaymentEvent } from "@/server/jobs/payment-event";
import { processPaymentRefund } from "@/server/jobs/payment-refund";
import { processSupplierSubmit } from "@/server/jobs/supplier-submit";
import { transitionSubOrder } from "@/server/domain/sub-order-transitions";
import {
  GatewayError,
  httpPaymentProvider,
  type CreatePaymentRequest,
  type PaymentProvider,
} from "@/server/payments/gateway-client";
import { getOrderPayments } from "@/server/domain/payments";
import { payOrder } from "@/server/payments/pay-order";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  products,
  orgProfiles,
  supplierProfiles,
  categories,
  supplierAgreements,
  buyerLocations,
  orders,
  subOrders,
  orderLines,
  subOrderEvents,
  ledgerEntries,
  proformaInvoices,
  cartItems,
  payments,
  orderPayments,
  paymentEvents,
} = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_poA_${run}`;
const buyerB = `t_poB_${run}`;
const alfa = `t_poAlfa_${run}`;
const beta = `t_poBeta_${run}`;
const delta = `t_poDelta_${run}`;
const twin = `t_poTwin_${run}`;
const suppliers = [alfa, beta, delta, twin];
const orgIds = [buyerA, buyerB, ...suppliers];
const NAMES: Record<string, string> = {
  [alfa]: "Alfa d.o.o.",
  [beta]: "Beta d.o.o.",
  [delta]: "Delta d.o.o.",
  [twin]: "Twin d.o.o.",
};
const TAX_A = String(randomInt(10_000_000, 99_999_999));
const sku = (label: string) => `${label}-${run}`;

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aOwner = actor(buyerA, "buyer");
const aMember = actor(buyerA, "buyer", "member");
const bOwner = actor(buyerB, "buyer");
const alfaOwner = actor(alfa, "supplier");
const platformAdmin = actor(`t_poP_${run}`, "platform");
const userIds = [
  aOwner.userId,
  aMember.userId,
  bOwner.userId,
  `u_${beta}`,
  alfaOwner.userId,
  platformAdmin.userId,
];

const KEY = `place-order-test-key-${run}`;
const GATEWAY_KEY = `place-order-gateway-key-${run}`;
const behaviour = { [delta]: { mode: "down" as const } };
const silent = createLogger({
  level: "error",
  destination: new Writable({ write: (_c, _e, done) => done() }),
});
/**
 * The REAL mock card gateway (D10-B3), in this process. Its signed callbacks go nowhere here (the callback route and
 * the worker are D11-B2c/d): `fetch` answers 200 without sending anything.
 */
const gateway = createGateway({
  publicUrl: "http://gateway.test",
  webhookSecret: "w".repeat(32),
  log: silent,
  fetch: async () => new Response(null, { status: 200 }),
});
const mock = createMockServer({
  supplierApiKey: KEY,
  behaviour,
  store: createStockStore({ seed: {}, defaultQty: 100, behaviour }),
  log: silent,
  gateway: { gateway, apiKey: GATEWAY_KEY },
});
/** A gateway that accepts the connection and never answers (the 2.5 s timeout). */
const hanging = createServer(() => {});
const urlOf = (server: { address(): unknown }) =>
  `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const p: Record<string, string> = {};
const loc: Record<string, string> = {};
let contractId = "";

// ───────────────────────── helpers ─────────────────────────

const fill = async (who: Actor, items: [string, number][]) => {
  for (const [label, quantity] of items) {
    await withTx(who, (tx) =>
      addCartItem(tx, who, { productId: p[label]!, quantity }),
    );
  }
};

/** The input the checkout screen would send: the chosen groups exactly as the view shows them. */
const confirm = (
  view: CheckoutView,
  modes: Record<string, PurchaseMode>,
  location = loc.a!,
  idempotencyKey: string = randomUUID(),
): PlaceOrderInput => ({
  idempotencyKey,
  deliveryLocationId: location,
  groups: view.groups
    .filter((g) => g.supplierOrgId in modes)
    .map((g) => ({
      supplierOrgId: g.supplierOrgId,
      mode: modes[g.supplierOrgId]!,
      lines: g.lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        vatRateBps: l.vatRateBps,
      })),
    })),
});

const placed = (result: PlaceOrderResult): PlacedOrder => {
  if (result.status !== "placed") {
    throw new Error(`expected an order, got ${result.status}`);
  }
  return result.order;
};

const ordersOf = (buyerOrgId: string) =>
  owner.select().from(orders).where(eq(orders.buyerOrgId, buyerOrgId));
const cartOf = async (buyerOrgId: string) =>
  (
    await owner
      .select({ productId: cartItems.productId, quantity: cartItems.quantity })
      .from(cartItems)
      .where(eq(cartItems.buyerOrgId, buyerOrgId))
  )
    .map(
      (r) =>
        `${Object.keys(p).find((k) => p[k] === r.productId)}×${r.quantity}`,
    )
    .sort();
const jobs = async (name: string, field: string, value: string) =>
  (
    await owner.execute<{ data: Record<string, unknown> }>(
      sql`select data from pgboss.job where name = ${name} and data->>${field} = ${value}`,
    )
  ).rows.map((r) => r.data);

beforeAll(async () => {
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => hanging.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("SUPPLIER_API_URL", urlOf(mock));
  vi.stubEnv("SUPPLIER_API_KEY", KEY);
  vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(mock)}/gateway`);
  vi.stubEnv("PAYMENT_GATEWAY_API_KEY", GATEWAY_KEY);
  await owner.transaction((tx) => seedSettings(tx));

  const now = new Date();
  await owner
    .insert(schema.user)
    .values(
      userIds.map((id) => ({ id, name: id, email: `${id}@example.test` })),
    );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: suppliers.includes(id) ? ("supplier" as const) : ("buyer" as const),
      status: "approved" as const,
      legalName: NAMES[id] ?? `Kupac ${id}`,
      taxId:
        id === buyerA || id === twin
          ? TAX_A
          : String(randomInt(10_000_000, 99_999_999)),
      vatNumber: id === buyerA ? "30/31-00000-1" : null,
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  await owner.insert(supplierProfiles).values(
    suppliers.map((id) => ({
      organizationId: id,
      commissionOverrideBps: id === beta ? 650 : null,
    })),
  );
  const addLocation = async (
    label: string,
    organizationId: string,
    archived = false,
  ) => {
    const [row] = await owner
      .insert(buyerLocations)
      .values({
        organizationId,
        label: `Lokacija ${label}`,
        addressLine: "Obala 7",
        city: "Budva",
        postalCode: "85310",
        contactName: "Ana",
        contactPhone: "+382 67 000 000",
        archivedAt: archived ? now : null,
      })
      .returning({ id: buyerLocations.id });
    loc[label] = row!.id;
  };
  await addLocation("a", buyerA);
  await addLocation("aArchived", buyerA, true);
  await addLocation("b", buyerB);

  const [category] = await owner
    .insert(categories)
    .values({ path: `tpo_${run}`, slug: `tpo-${run}`, name: "Kat", depth: 1 })
    .returning({ id: categories.id });
  const add = async (
    label: string,
    supplierOrgId: string,
    price: number,
    vat = 2100,
  ) => {
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId,
        categoryId: category!.id,
        sku: sku(label),
        name: `Proizvod ${label}`,
        basePriceCents: price,
        vatRateBps: vat,
        status: "active",
      })
      .returning({ id: products.id });
    p[label] = row!.id;
  };
  await add("AL-1", alfa, 1000);
  await add("AL-2", alfa, 333, 700);
  await add("BE-1", beta, 2500);
  await add("DE-1", delta, 700);
  await add("TW-1", twin, 500);
  const [contract] = await owner
    .insert(supplierAgreements)
    .values({
      buyerOrgId: buyerA,
      supplierOrgId: beta,
      status: "active",
      paymentTermDays: 30,
      requestedByUserId: aOwner.userId,
      decidedByUserId: `u_${beta}`,
      decidedAt: now,
    })
    .returning({ id: supplierAgreements.id });
  contractId = contract!.id;
});

beforeEach(async () => {
  await owner
    .delete(cartItems)
    .where(inArray(cartItems.buyerOrgId, [buyerA, buyerB]));
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
  const mine = sql`select id from orders where buyer_org_id in (${ids})`;
  const subs = sql`select id from sub_orders where order_id in (${mine})`;
  await owner.execute(
    sql`delete from pgboss.job where name = 'payment.refund' and data->>'orderId' in (select id::text from orders where buyer_org_id in (${ids}))`,
  );
  await owner.execute(
    sql`delete from pgboss.job where name in ('email.send', 'invoice.render', 'supplier.submit')
        and (data->>'id' in (select id::text from orders where buyer_org_id in (${ids}))
             or data->>'id' in (select id::text from sub_orders where buyer_org_id in (${ids}))
             or data->>'subOrderId' in (select id::text from sub_orders where buyer_org_id in (${ids}))
             or data->>'invoiceId' in (select id::text from proforma_invoices where buyer_org_id in (${ids})))`,
  );
  await owner.execute(
    sql`delete from ledger_entries where sub_order_id in (${subs})`,
  );
  await owner.execute(
    sql`delete from pgboss.job where name = 'email.send' and data->>'template' = 'sub-order-status-changed'
        and data->>'id' in (select id::text from sub_order_events where sub_order_id in (${subs}))`,
  );
  await owner.execute(
    sql`delete from audit_log where entity_type = 'sub_order' and entity_id in (select id::text from sub_orders where order_id in (${mine}))`,
  );
  await owner.execute(
    sql`delete from sub_order_events where sub_order_id in (${subs})`,
  );
  await owner.execute(
    sql`delete from order_lines where sub_order_id in (${subs})`,
  );
  await owner.execute(
    sql`delete from proforma_invoices where order_id in (${mine})`,
  );
  await owner.execute(
    sql`delete from order_payments where order_id in (${mine})`,
  );
  await owner.execute(
    sql`delete from payment_events where payment_id in (select id from payments where order_id in (${mine}))`,
  );
  await owner.execute(
    sql`delete from audit_log where entity_type = 'payment' and entity_id in (select id::text from payments where order_id in (${mine}))`,
  );
  await owner.execute(sql`delete from payments where order_id in (${mine})`);
  await owner.execute(sql`delete from sub_orders where order_id in (${mine})`);
  await owner.execute(sql`delete from orders where buyer_org_id in (${ids})`);
  await owner.execute(
    sql`delete from cart_items where buyer_org_id in (${ids})`,
  );
  await owner.execute(sql`delete from carts where buyer_org_id in (${ids})`);
  await owner.execute(
    sql`delete from supplier_agreements where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from products where supplier_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tpo_${run}`}::ltree`,
  );
  await owner.execute(
    sql`delete from buyer_locations where organization_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from supplier_profiles where organization_id in (${ids})`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(inArray(schema.user.id, userIds));
  vi.unstubAllEnvs();
  await new Promise((resolve) => mock.close(resolve));
  hanging.closeAllConnections();
  await new Promise((resolve) => hanging.close(resolve));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

// ───────────────────────── the order itself ─────────────────────────

describe("placeOrder: one order, one sub-order per supplier, each in its mode", () => {
  let order: PlacedOrder;
  /** The cart right after the order (the file's beforeEach empties it before every test). */
  let cartAfter: string[];

  beforeAll(async () => {
    await owner.delete(cartItems).where(eq(cartItems.buyerOrgId, buyerA));
    await fill(aMember, [
      ["AL-1", 3],
      ["AL-2", 4],
      ["BE-1", 2],
      ["DE-1", 1],
    ]);
    const view = await getCheckout(aMember);
    order = placed(
      await placeOrder(
        aMember,
        confirm(view, { [alfa]: "platform", [beta]: "direct" }),
      ),
    );
    cartAfter = await cartOf(buyerA);
  });

  it("answers the order: numbers, sub-orders in supplier order, the card part and the direct part", async () => {
    expect(order.number).toMatch(/^ORD-\d{4}-\d{6}$/);
    expect(
      order.subOrders.map((s) => [s.number, s.supplierName, s.mode]),
    ).toEqual([
      [`${order.number}-1`, "Alfa d.o.o.", "platform"],
      [`${order.number}-2`, "Beta d.o.o.", "direct"],
    ]);
    // Alfa: 3 × 10.00 = 30.00 + 6.30 · 4 × 3.33 = 13.32 + 0.93 (7 % of 13.32 = 0.9324) → 50.55. Beta: 50.00 + 10.50.
    expect(order.platformGrossCents).toBe(5055);
    expect(order.directGrossCents).toBe(6050);
    expect([order.netCents, order.vatCents, order.grossCents]).toEqual([
      9332, 1773, 11105,
    ]);
    // D11-B2b: the card payment was started after the commit — the gateway's hosted page.
    expect(order.paymentRedirectUrl).toMatch(
      /^http:\/\/gateway\.test\/gateway\/pay\/pay_/,
    );
  });

  it("Σ sub-orders = order; Σ lines = sub-order; snapshots of the buyer, the delivery and the lines", async () => {
    const [row] = await owner
      .select()
      .from(orders)
      .where(eq(orders.id, order.id));
    const subs = await owner
      .select()
      .from(subOrders)
      .where(eq(subOrders.orderId, order.id))
      .orderBy(subOrders.number);
    for (const key of ["netCents", "vatCents", "grossCents"] as const) {
      expect(row![key]).toBe(subs.reduce((sum, s) => sum + s[key], 0));
    }
    for (const sub of subs) {
      const lines = await owner
        .select()
        .from(orderLines)
        .where(eq(orderLines.subOrderId, sub.id))
        .orderBy(orderLines.position);
      expect(sub.netCents).toBe(lines.reduce((s, l) => s + l.lineNetCents, 0));
      expect(sub.vatCents).toBe(lines.reduce((s, l) => s + l.lineVatCents, 0));
      expect(lines.map((l) => l.position)).toEqual(lines.map((_, i) => i + 1));
    }
    const alfaLines = await owner
      .select()
      .from(orderLines)
      .where(eq(orderLines.subOrderId, subs[0]!.id))
      .orderBy(orderLines.position);
    expect(
      alfaLines.map((l) => [
        l.sku,
        l.name,
        l.unitPriceCents,
        l.quantity,
        l.vatRateBps,
        l.lineVatCents,
      ]),
    ).toEqual([
      [sku("AL-1"), "Proizvod AL-1", 1000, 3, 2100, 630],
      [sku("AL-2"), "Proizvod AL-2", 333, 4, 700, 93],
    ]);
    expect(row!.buyerSnapshot).toMatchObject({
      legal_name: `Kupac ${buyerA}`,
      tax_id: TAX_A,
      vat_number: "30/31-00000-1",
    });
    expect(row!.deliverySnapshot).toMatchObject({
      label: "Lokacija a",
      city: "Budva",
      contact_name: "Ana",
    });
    expect(
      subs.every(
        (s) => s.status === "pending" && s.supplierSubmission === "pending",
      ),
    ).toBe(true);
    expect(row!.placedByUserId).toBe(aMember.userId);
  });

  it("commission: the rate resolved and snapshotted per supplier (default 800, Beta's override 650), on the NET", async () => {
    const subs = await owner
      .select()
      .from(subOrders)
      .where(eq(subOrders.orderId, order.id))
      .orderBy(subOrders.number);
    expect(subs.map((s) => [s.commissionBps, s.commissionCents])).toEqual([
      [800, commissionCents(4332, 800)],
      [650, commissionCents(5000, 650)],
    ]);
  });

  it("ledger — platform: sale + commission, payable + commission = gross · direct: the commission only, Σ = −commission", async () => {
    const subs = await owner
      .select()
      .from(subOrders)
      .where(eq(subOrders.orderId, order.id))
      .orderBy(subOrders.number);
    const entriesOf = (subOrderId: string) =>
      owner
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.subOrderId, subOrderId))
        .orderBy(ledgerEntries.id);
    const [platformSub, directSub] = subs;
    const platform = await entriesOf(platformSub!.id);
    expect(platform.map((e) => [e.type, e.amountCents])).toEqual([
      ["sale", platformSub!.grossCents],
      ["commission", -platformSub!.commissionCents],
    ]);
    const platformBalance = platform.reduce((s, e) => s + e.amountCents, 0);
    expect(platformBalance).toBe(
      payableCents(platformSub!.grossCents, platformSub!.commissionCents),
    );
    expect(platformBalance + platformSub!.commissionCents).toBe(
      platformSub!.grossCents,
    );

    const direct = await entriesOf(directSub!.id);
    expect(direct.map((e) => [e.type, e.amountCents])).toEqual([
      ["commission", -directSub!.commissionCents],
    ]);
    expect(direct.every((e) => e.createdByUserId === aMember.userId)).toBe(
      true,
    );
    expect(platform[0]!.description).toBe(`Prodaja ${platformSub!.number}`);
  });

  it("one `pending` event per sub-order, by the buyer", async () => {
    const events = await owner
      .select()
      .from(subOrderEvents)
      .where(
        inArray(
          subOrderEvents.subOrderId,
          order.subOrders.map((s) => s.id),
        ),
      );
    expect(events).toHaveLength(2);
    expect(
      events.every(
        (e) =>
          e.fromStatus === null &&
          e.toStatus === "pending" &&
          e.actorUserId === aMember.userId &&
          e.actorOrgId === buyerA,
      ),
    ).toBe(true);
  });

  it("the pro-forma covers the platform part only: Alfa's section, its totals, VAT per rate, number, due date", async () => {
    const invoices = await owner
      .select()
      .from(proformaInvoices)
      .where(eq(proformaInvoices.orderId, order.id));
    expect(invoices).toHaveLength(1);
    const [invoice] = invoices;
    expect(invoice!.number).toMatch(/^PF-\d{4}-\d{6}$/);
    expect(invoice!.paymentReference).toBe(invoice!.number.replace(/\D/g, ""));
    expect([invoice!.netCents, invoice!.vatCents, invoice!.grossCents]).toEqual(
      [4332, 723, 5055],
    );
    expect(invoice!.vatBreakdown).toEqual([
      { rate_bps: 700, net_cents: 1332, vat_cents: 93 },
      { rate_bps: 2100, net_cents: 3000, vat_cents: 630 },
    ]);
    const content = invoice!.contentSnapshot as ProformaContent;
    expect(content.order_number).toBe(order.number);
    expect(
      content.sections.map((s) => [
        s.sub_order_number,
        s.supplier_name,
        s.gross_cents,
      ]),
    ).toEqual([[`${order.number}-1`, "Alfa d.o.o.", 5055]]);
    expect(invoice!.issuerSnapshot).toMatchObject({
      legal_name: expect.any(String),
      iban: expect.any(String),
    });
    const days = await owner.execute<{ d: number }>(
      sql`select (${invoice!.dueDate}::date - (${invoice!.issuedAt}::timestamptz at time zone 'Europe/Podgorica')::date) as d`,
    );
    expect(Number(days.rows[0]!.d)).toBe(8);
  });

  it("payment status from the platform part (unpaid); ordered lines left the cart, Delta's line stays", async () => {
    const [row] = await owner
      .select()
      .from(orders)
      .where(eq(orders.id, order.id));
    expect([row!.status, row!.paymentStatus]).toEqual([
      "in_progress",
      "unpaid",
    ]);
    expect(cartAfter).toEqual(["DE-1×1"]);
  });

  it("jobs in the same transaction: the buyer's confirmation, the pro-forma PDF, the direct sub-order's e-mail and submission", async () => {
    expect(await jobs("email.send", "id", order.id)).toEqual([
      { template: "order-confirmation", id: order.id },
    ]);
    const [invoice] = await owner
      .select({ id: proformaInvoices.id })
      .from(proformaInvoices)
      .where(eq(proformaInvoices.orderId, order.id));
    expect(await jobs("invoice.render", "invoiceId", invoice!.id)).toHaveLength(
      1,
    );
    // Only the DIRECT sub-order goes to its supplier now (e-mail + API); the platform one waits for the payment
    // (D11-B2 enqueues both — an unpaid card part may still expire).
    const [platformSub, directSub] = order.subOrders;
    expect(await jobs("email.send", "id", directSub!.id)).toEqual([
      { template: "supplier-new-sub-order", id: directSub!.id },
    ]);
    expect(await jobs("supplier.submit", "subOrderId", directSub!.id)).toEqual([
      { subOrderId: directSub!.id },
    ]);
    expect(await jobs("email.send", "id", platformSub!.id)).toEqual([]);
    expect(
      await jobs("supplier.submit", "subOrderId", platformSub!.id),
    ).toEqual([]);
  });
});

describe("placeOrder: a direct-only order", () => {
  it("has no pro-forma and no PDF job, and nothing is due to the platform (not_applicable)", async () => {
    await fill(aOwner, [["BE-1", 1]]);
    const order = placed(
      await placeOrder(
        aOwner,
        confirm(await getCheckout(aOwner), { [beta]: "direct" }),
      ),
    );
    expect(order.platformGrossCents).toBe(0);
    const [row] = await owner
      .select()
      .from(orders)
      .where(eq(orders.id, order.id));
    expect(row!.paymentStatus).toBe("not_applicable");
    expect(
      await owner
        .select()
        .from(proformaInvoices)
        .where(eq(proformaInvoices.orderId, order.id)),
    ).toEqual([]);
    const [sub] = await owner
      .select()
      .from(subOrders)
      .where(eq(subOrders.orderId, order.id));
    expect(sub!.orderPaymentStatus).toBe("not_applicable");
  });
});

// ───────────────────────── the order e-mails (email.send processor) ─────────────────────────

describe("order e-mails: what the email.send processor sends", () => {
  const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
  const mailIds: string[] = [];
  type Mail = { subject: string; text: string };
  const mailsTo = async (orgId: string): Promise<Mail[]> => {
    const query = encodeURIComponent(`to:"${orgId}@example.test"`);
    const found = (await (
      await fetch(`${mailpitApi}/search?query=${query}`)
    ).json()) as { messages: { ID: string }[] };
    const mails: Mail[] = [];
    for (const { ID } of found.messages) {
      mailIds.push(ID);
      const full = (await (
        await fetch(`${mailpitApi}/message/${ID}`)
      ).json()) as { Subject: string; Text: string };
      mails.push({ subject: full.Subject, text: full.Text });
    }
    return mails;
  };
  const buyerName = `Kupac ${buyerA}`;
  let order: PlacedOrder;
  let platformSub: PlacedOrder["subOrders"][number];
  let directSub: PlacedOrder["subOrders"][number];

  beforeAll(async () => {
    await fill(aOwner, [
      ["AL-1", 3],
      ["BE-1", 2],
    ]);
    order = placed(
      await placeOrder(
        aOwner,
        confirm(await getCheckout(aOwner), {
          [alfa]: "platform",
          [beta]: "direct",
        }),
      ),
    );
    expect(order.subOrders).toHaveLength(2);
    platformSub = order.subOrders[0]!;
    directSub = order.subOrders[1]!;
  });

  afterAll(async () => {
    if (mailIds.length > 0) {
      await fetch(`${mailpitApi}/messages`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ IDs: [...new Set(mailIds)] }),
      });
    }
    closeEmail();
  });

  it("the buyer's confirmation: to the buyer's contact e-mail, every sub-order with its supplier and lines, the order page", async () => {
    await processEmailSend({ template: "order-confirmation", id: order.id });
    const mails = (await mailsTo(buyerA)).filter((m) =>
      m.subject.includes(order.number),
    );
    expect(mails).toHaveLength(1);
    const [mail] = mails;
    expect(mail!.subject).toBe(`Primili smo Vašu porudžbinu ${order.number}`);
    for (const piece of [
      platformSub.number,
      directSub.number,
      "Alfa d.o.o.",
      "Beta d.o.o.",
      sku("AL-1"),
      sku("BE-1"),
      // The list page opens the order's panel (there is no /kupac/porudzbine/<id> page).
      new URL(`/kupac/porudzbine?open=${order.id}`, env.APP_URL).toString(),
    ]) {
      expect(mail!.text).toContain(piece);
    }
    // Each line once, under its own sub-order; sub-orders in number order: -1 (Alfa) before -2 (Beta).
    expect(mail!.text.split(sku("AL-1")).length - 1).toBe(1);
    expect(mail!.text.split(sku("BE-1")).length - 1).toBe(1);
    expect(mail!.text.indexOf(sku("AL-1"))).toBeLessThan(
      mail!.text.indexOf("Beta d.o.o."),
    );
    expect(mail!.text.indexOf("Beta d.o.o.")).toBeLessThan(
      mail!.text.indexOf(sku("BE-1")),
    );
  });

  it("a direct sub-order: to its supplier only, with its own lines only — nothing of the other supplier or the order", async () => {
    await processEmailSend({
      template: "supplier-new-sub-order",
      id: directSub.id,
    });
    const [mail, ...more] = await mailsTo(beta);
    expect(more).toHaveLength(0);
    expect(mail!.subject).toBe(
      `Nova porudžbina ${directSub.number}: ${buyerName}`,
    );
    expect(mail!.text).toContain(sku("BE-1"));
    expect(mail!.text).toContain("Kupac kupuje po ugovoru sa Vama");
    expect(mail!.text).toContain(
      new URL("/dobavljac/porudzbine", env.APP_URL).toString(),
    );
    expect(mail!.text).not.toContain(sku("AL-1"));
    expect(mail!.text).not.toContain("Alfa d.o.o.");
    expect(mail!.text).not.toContain(platformSub.number);
    expect(await mailsTo(alfa)).toHaveLength(0);
  });

  it("a platform sub-order: nothing while unpaid; sent once the order is paid (what D11-B2 enqueues)", async () => {
    await processEmailSend({
      template: "supplier-new-sub-order",
      id: platformSub.id,
    });
    expect(await mailsTo(alfa)).toHaveLength(0);

    // What recompute_order writes after a receipt (D11-B2); the owner stands in for the worker here.
    await owner
      .update(subOrders)
      .set({ orderPaymentStatus: "paid" })
      .where(eq(subOrders.id, platformSub.id));
    await processEmailSend({
      template: "supplier-new-sub-order",
      id: platformSub.id,
    });
    const [mail, ...more] = await mailsTo(alfa);
    expect(more).toHaveLength(0);
    expect(mail!.subject).toBe(
      `Nova porudžbina ${platformSub.number}: ${buyerName}`,
    );
    expect(mail!.text).toContain("Kupac je platio karticom");
    expect(mail!.text).toContain(sku("AL-1"));
    expect(mail!.text).not.toContain(sku("BE-1"));
  });

  it("a cancelled sub-order (even a paid one), an unknown id or a non-UUID id: nothing sent, no error", async () => {
    await owner
      .update(subOrders)
      .set({ status: "cancelled", cancelReason: "test" })
      .where(inArray(subOrders.id, [directSub.id, platformSub.id]));
    const before = {
      alfa: (await mailsTo(alfa)).length,
      beta: (await mailsTo(beta)).length,
    };
    for (const id of [directSub.id, platformSub.id]) {
      await processEmailSend({ template: "supplier-new-sub-order", id });
    }
    expect((await mailsTo(alfa)).length).toBe(before.alfa);
    expect((await mailsTo(beta)).length).toBe(before.beta);

    for (const template of [
      "order-confirmation",
      "supplier-new-sub-order",
    ] as const) {
      for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
        await expect(
          processEmailSend({ template, id }),
        ).resolves.toBeUndefined();
      }
    }
  });
});

// ───────────────────────── "changed": nothing is ordered ─────────────────────────

describe("placeOrder: anything different from what was confirmed → `changed`, nothing written", () => {
  const expectChanged = async (input: PlaceOrderInput) => {
    const before = (await ordersOf(buyerA)).length;
    const cartBefore = await cartOf(buyerA);
    const result = await placeOrder(aOwner, input);
    expect(result.status).toBe("changed");
    expect((await ordersOf(buyerA)).length).toBe(before);
    expect(await cartOf(buyerA)).toEqual(cartBefore);
    return result.status === "changed" ? result.checkout : null;
  };

  it("a price changed since the view: the fresh view shows the new price; confirming it with the same key orders", async () => {
    await fill(aOwner, [["AL-1", 1]]);
    const input = confirm(await getCheckout(aOwner), { [alfa]: "platform" });
    await owner
      .update(products)
      .set({ basePriceCents: 1100 })
      .where(eq(products.id, p["AL-1"]!));
    try {
      const fresh = await expectChanged(input);
      expect(fresh!.groups[0]!.lines[0]!.unitPriceCents).toBe(1100);
      // Nothing was stored, so the same key may confirm the new view.
      const again = confirm(
        fresh!,
        { [alfa]: "platform" },
        loc.a,
        input.idempotencyKey,
      );
      expect((await placeOrder(aOwner, again)).status).toBe("placed");
    } finally {
      await owner
        .update(products)
        .set({ basePriceCents: 1000 })
        .where(eq(products.id, p["AL-1"]!));
    }
  });

  it("A2: a VAT rate changed since the view (same net price): nothing ordered; the fresh view shows the new rate and gross; confirming it orders at that rate", async () => {
    await fill(aOwner, [["AL-1", 1]]);
    const input = confirm(await getCheckout(aOwner), { [alfa]: "platform" });
    expect(input.groups[0]!.lines[0]!.vatRateBps).toBe(2100);
    await owner
      .update(products)
      .set({ vatRateBps: 700 })
      .where(eq(products.id, p["AL-1"]!));
    try {
      const fresh = await expectChanged(input);
      const line = fresh!.groups[0]!.lines[0]!;
      expect([line.unitPriceCents, line.vatRateBps, line.grossCents]).toEqual([
        1000, 700, 1070,
      ]);
      const again = confirm(
        fresh!,
        { [alfa]: "platform" },
        loc.a,
        input.idempotencyKey,
      );
      const result = await placeOrder(aOwner, again);
      expect(result.status).toBe("placed");
      expect(placed(result).grossCents).toBe(1070);
    } finally {
      await owner
        .update(products)
        .set({ vatRateBps: 2100 })
        .where(eq(products.id, p["AL-1"]!));
    }
  });

  it("another member changed a quantity, or a line is missing from the confirmation", async () => {
    await fill(aOwner, [
      ["AL-1", 1],
      ["AL-2", 1],
    ]);
    const view = await getCheckout(aOwner);
    const input = confirm(view, { [alfa]: "platform" });
    await withTx(aMember, (tx) =>
      updateCartItem(tx, aMember, { productId: p["AL-1"]!, quantity: 5 }),
    );
    await expectChanged(input);

    const fresh = confirm(await getCheckout(aOwner), { [alfa]: "platform" });
    fresh.groups[0]!.lines.pop();
    await expectChanged(fresh);
  });

  it("direct mode without an active contract (a forged mode) and a group whose supplier did not answer", async () => {
    await fill(aOwner, [
      ["AL-1", 1],
      ["DE-1", 1],
    ]);
    const view = await getCheckout(aOwner);
    await expectChanged(confirm(view, { [alfa]: "direct" }));
    await expectChanged(confirm(view, { [delta]: "platform" }));
  });

  it("the contract ended between the view and the order", async () => {
    await fill(aOwner, [["BE-1", 1]]);
    const input = confirm(await getCheckout(aOwner), { [beta]: "direct" });
    await owner
      .update(supplierAgreements)
      .set({ status: "ended", endedAt: new Date() })
      .where(eq(supplierAgreements.id, contractId));
    try {
      const fresh = await expectChanged(input);
      expect(fresh!.groups[0]!.modes).toEqual(["platform"]);
    } finally {
      await owner
        .update(supplierAgreements)
        .set({ status: "active", endedAt: null })
        .where(eq(supplierAgreements.id, contractId));
    }
  });
});

// ───────────────────────── idempotency and locking ─────────────────────────

describe("placeOrder: idempotency and the cart lock", () => {
  it("the same request twice → the same order, one row; the same key with a different request → Validation", async () => {
    await fill(aOwner, [["AL-1", 2]]);
    const input = confirm(await getCheckout(aOwner), { [alfa]: "platform" });
    const first = placed(await placeOrder(aOwner, input));
    const second = placed(await placeOrder(aOwner, input));
    expect(second).toEqual(first);
    const withKey = await owner
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.buyerOrgId, buyerA),
          eq(orders.idempotencyKey, input.idempotencyKey),
        ),
      );
    expect(withKey).toHaveLength(1);

    const different = { ...input, deliveryLocationId: loc.b! };
    const error = await placeOrder(aOwner, different).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Validation);
    expect((error as Validation).fieldErrors).toHaveProperty("idempotencyKey");
  });

  it("another buyer's key is another order (the key is scoped to the buyer)", async () => {
    await fill(aOwner, [["AL-1", 1]]);
    await fill(bOwner, [["AL-1", 1]]);
    const key = randomUUID();
    const a = placed(
      await placeOrder(
        aOwner,
        confirm(await getCheckout(aOwner), { [alfa]: "platform" }, loc.a, key),
      ),
    );
    const b = placed(
      await placeOrder(
        bOwner,
        confirm(await getCheckout(bOwner), { [alfa]: "platform" }, loc.b, key),
      ),
    );
    expect(b.id).not.toBe(a.id);
  });

  it("the same request sent twice AT ONCE (double click) → one order, both answers name it", async () => {
    await fill(aOwner, [["AL-2", 1]]);
    const input = confirm(await getCheckout(aOwner), { [alfa]: "platform" });
    const before = (await ordersOf(buyerA)).length;
    const [x, y] = await Promise.all([
      placeOrder(aOwner, input),
      placeOrder(aOwner, input),
    ]);
    expect(placed(x).id).toBe(placed(y).id);
    expect((await ordersOf(buyerA)).length).toBe(before + 1);
  });

  it("two checkouts of the same cart with DIFFERENT keys at once: they take turns on the cart lines — one order, the other `changed`", async () => {
    await fill(aOwner, [["AL-2", 2]]);
    const view = await getCheckout(aOwner);
    const before = (await ordersOf(buyerA)).length;
    const results = await Promise.all([
      placeOrder(aOwner, confirm(view, { [alfa]: "platform" })),
      placeOrder(aMember, confirm(view, { [alfa]: "platform" })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["changed", "placed"]);
    expect((await ordersOf(buyerA)).length).toBe(before + 1);
  });
});

// ───────────────────────── refusals and rollback ─────────────────────────

describe("placeOrder: refusals", () => {
  it("a delivery location of another buyer → not found; an archived one → 409 DELIVERY_LOCATION_ARCHIVED", async () => {
    await fill(aOwner, [["AL-1", 1]]);
    const view = await getCheckout(aOwner);
    expect(
      await outcomeOf(() =>
        placeOrder(aOwner, confirm(view, { [alfa]: "platform" }, loc.b)),
      ),
    ).toBe("not_found");
    const error = await placeOrder(
      aOwner,
      confirm(view, { [alfa]: "platform" }, loc.aArchived),
    ).catch((e: unknown) => e);
    expect((error as Conflict).reason).toBe("DELIVERY_LOCATION_ARCHIVED");
    expect(await cartOf(buyerA)).toEqual(["AL-1×1"]);
  });

  it("a supplier with the buyer's own tax ID → 409 SAME_COMPANY", async () => {
    await fill(aOwner, [["TW-1", 1]]);
    const error = await placeOrder(
      aOwner,
      confirm(await getCheckout(aOwner), { [twin]: "platform" }),
    ).catch((e: unknown) => e);
    expect((error as Conflict).reason).toBe("SAME_COMPANY");
  });

  it("a quantity that breaks the product's rule as it is NOW (minimum raised) → Validation on that line", async () => {
    await fill(aOwner, [["AL-1", 1]]);
    const view = await getCheckout(aOwner);
    await owner
      .update(products)
      .set({ minOrderQty: 2, orderStep: 2 })
      .where(eq(products.id, p["AL-1"]!));
    try {
      const error = await placeOrder(
        aOwner,
        confirm(view, { [alfa]: "platform" }),
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Validation);
      expect((error as Validation).fieldErrors).toHaveProperty([
        "groups.0.lines.0.quantity",
      ]);
    } finally {
      await owner
        .update(products)
        .set({ minOrderQty: 1, orderStep: 1 })
        .where(eq(products.id, p["AL-1"]!));
    }
  });

  it("suppliers and the platform cannot order (not their area)", async () => {
    const input = confirm(
      { groups: [], netCents: 0, vatCents: 0, grossCents: 0 },
      {},
    );
    for (const who of [
      actor(alfa, "supplier"),
      actor(`t_poP_${run}`, "platform"),
    ]) {
      expect(await outcomeOf(() => placeOrder(who, input))).toBe("not_found");
    }
  });
});

// ───────────────────────── card payment: payOrder / startCardPayment (D11-B2b) ─────────────────────────

describe('card payment: started after the checkout, picked up again by "Platite"', () => {
  const paymentsOf = (orderId: string) =>
    owner
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(payments.createdAt);
  /** An order of buyer A with Alfa (card) and, when asked, Beta (direct). */
  const cardOrder = async (deps = {}, withDirect = false) => {
    await fill(aMember, [
      ["AL-1", 2],
      ...(withDirect ? [["BE-1", 1] as [string, number]] : []),
    ]);
    const modes: Record<string, PurchaseMode> = { [alfa]: "platform" };
    if (withDirect) modes[beta] = "direct";
    return placed(
      await placeOrder(
        aMember,
        confirm(await getCheckout(aMember), modes),
        deps,
      ),
    );
  };
  const nothingToPay = expect.objectContaining({ reason: "NOTHING_TO_PAY" });

  it("checkout with a card part: one `pending` attempt for the platform part only, the buyer is sent to its page", async () => {
    const sent: CreatePaymentRequest[] = [];
    const spy: PaymentProvider = {
      ...httpPaymentProvider,
      createPayment: (request, key) => {
        sent.push(request);
        return httpPaymentProvider.createPayment(request, key);
      },
    };
    const order = await cardOrder({ provider: spy }, true);
    // Alfa: 2 × 10.00 + 21 % = 24.20; Beta's direct part is not paid here.
    expect(order.platformGrossCents).toBe(2420);

    const [row, ...more] = await paymentsOf(order.id);
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      buyerOrgId: buyerA,
      status: "pending",
      amountCents: 2420,
      currency: "EUR",
      refundedCents: 0,
    });
    const gp = gateway.getPayment(row!.providerRef!);
    expect(gp).toMatchObject({
      status: "requires_card",
      amountCents: 2420,
      reference: row!.id,
      description: order.number,
      returnUrl: new URL(
        `/kupac/porudzbine/${order.id}/placanje`,
        env.APP_URL,
      ).toString(),
    });
    expect(order.paymentRedirectUrl).toBe(gp!.hostedUrl);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.callbackUrl).toBe(
      new URL("/api/payments/callback", env.APP_URL).toString(),
    );
  });

  it('"Platite" again — also twice at once, by another member: the same attempt and the same page, never a second payment', async () => {
    const order = await cardOrder();
    const again = await payOrder(aOwner, { orderId: order.id });
    const both = await Promise.all([
      payOrder(aOwner, { orderId: order.id }),
      payOrder(aMember, { orderId: order.id }),
    ]);
    for (const answer of [again, ...both]) {
      expect(answer).toEqual({
        status: "redirect",
        redirectUrl: order.paymentRedirectUrl,
      });
    }
    expect(await paymentsOf(order.id)).toHaveLength(1);
  });

  it("two clicks take turns: payOrder waits for the order's lock before it looks for an open attempt", async () => {
    const order = await cardOrder();
    const client = await ownerPool.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [
        `pay:${order.id}`,
      ]);
      const click = payOrder(aOwner, { orderId: order.id });
      let waiting = 0;
      for (let i = 0; i < 50 && waiting === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const res = await owner.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
        );
        waiting = res.rows[0]!.n;
      }
      expect(waiting).toBe(1);
      await client.query("commit");
      expect(await click).toEqual({
        status: "redirect",
        redirectUrl: order.paymentRedirectUrl,
      });
    } finally {
      client.release();
    }
    expect(await paymentsOf(order.id)).toHaveLength(1);
  });

  it('the gateway does not answer: the order is placed anyway (no URL, the attempt stays `created`); later "Platite" picks it up', async () => {
    vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(hanging)}/gateway`);
    const started = Date.now();
    const order = await cardOrder();
    expect(Date.now() - started).toBeLessThan(6_000);
    expect(order.paymentRedirectUrl).toBeNull();
    const [attempt] = await paymentsOf(order.id);
    expect(attempt).toMatchObject({ status: "created", providerRef: null });
    expect(await payOrder(aOwner, { orderId: order.id })).toEqual({
      status: "unavailable",
    });

    vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(mock)}/gateway`);
    const answer = await payOrder(aOwner, { orderId: order.id });
    expect(answer.status).toBe("redirect");
    const [row, ...more] = await paymentsOf(order.id);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: attempt!.id, status: "pending" });
    expect(row!.providerRef).toMatch(/^pay_/);
  });

  it("a gateway answer for another payment or another amount is not used: `unavailable`, the attempt stays `created`", async () => {
    const lying: PaymentProvider = {
      ...httpPaymentProvider,
      createPayment: async (request, key) => ({
        ...(await httpPaymentProvider.createPayment(request, key)),
        amountCents: request.amountCents + 1,
      }),
    };
    const order = await cardOrder({ provider: lying });
    expect(order.paymentRedirectUrl).toBeNull();
    expect(
      await payOrder(aOwner, { orderId: order.id }, { provider: lying }),
    ).toEqual({ status: "unavailable" });
    const otherReference: PaymentProvider = {
      ...httpPaymentProvider,
      createPayment: async (request, key) => ({
        ...(await httpPaymentProvider.createPayment(request, key)),
        reference: randomUUID(),
      }),
    };
    expect(
      await payOrder(
        aOwner,
        { orderId: order.id },
        { provider: otherReference },
      ),
    ).toEqual({ status: "unavailable" });
    const rows = await paymentsOf(order.id);
    expect(rows.map((r) => [r.status, r.providerRef])).toEqual([
      ["created", null],
    ]);
  });

  it("a card the gateway declined: that attempt is not reused — a new attempt, a new page", async () => {
    const order = await cardOrder();
    const [first] = await paymentsOf(order.id);
    expect(
      gateway.payWithCard(first!.providerRef!, TEST_CARDS.declined),
    ).toMatchObject({ outcome: "completed", status: "declined" });

    const answer = await payOrder(aOwner, { orderId: order.id });
    const rows = await paymentsOf(order.id);
    expect(rows).toHaveLength(2);
    // The declined one stays `pending` until the worker processes its event (D11-B2d) and marks it `failed`.
    expect(rows.map((r) => r.status)).toEqual(["pending", "pending"]);
    expect(answer).toEqual({
      status: "redirect",
      redirectUrl: gateway.getPayment(rows[1]!.providerRef!)!.hostedUrl,
    });
    expect(answer).not.toEqual({
      status: "redirect",
      redirectUrl: order.paymentRedirectUrl,
    });
  });

  it("the gateway restarted and lost the attempt's payment: a NEW attempt, and paying it is booked (issue 271)", async () => {
    const order = await cardOrder();
    const [first] = await paymentsOf(order.id);
    // mock-services keeps payments in memory: after a restart (any deploy) the same Idempotency-Key opens a NEW
    // payment, with another id than the one our attempt holds.
    const restarted = createGateway({
      publicUrl: "http://gateway.test",
      webhookSecret: "w".repeat(32),
      log: silent,
      fetch: async () => new Response(null, { status: 200 }),
    });
    const viaRestarted: PaymentProvider = {
      ...httpPaymentProvider,
      createPayment: async (request, key) =>
        restarted.createPayment({ ...request, currency: "EUR" }, key),
      getPayment: async (id) => restarted.getPayment(id) ?? null,
    };

    const answer = await payOrder(
      aOwner,
      { orderId: order.id },
      { provider: viaRestarted },
    );
    const rows = await paymentsOf(order.id);
    expect(rows.map((r) => [r.id, r.status, r.providerRef])).toEqual([
      [first!.id, "pending", first!.providerRef],
      [rows[1]!.id, "pending", expect.stringMatching(/^pay_/)],
    ]);
    const fresh = restarted.getPayment(rows[1]!.providerRef!)!;
    expect(fresh.reference).toBe(rows[1]!.id);
    expect(answer).toEqual({
      status: "redirect",
      redirectUrl: fresh.hostedUrl,
    });

    // The buyer pays on that page: the worker matches the event to the new attempt and books it.
    restarted.payWithCard(fresh.id, TEST_CARDS.success);
    expect(
      await processPaymentEvent(
        {
          eventId: `evt_test${randomBytes(6).toString("hex")}`,
          paymentId: fresh.id,
        },
        { provider: viaRestarted },
      ),
    ).toBe("succeeded");
    const [after] = await owner
      .select({ s: orders.paymentStatus })
      .from(orders)
      .where(eq(orders.id, order.id));
    expect(after!.s).toBe("paid");
  });

  it("an open attempt for an amount no longer due (a card part cancelled since) or one already `failed` is not reused", async () => {
    await fill(aMember, [
      ["AL-1", 2],
      ["BE-1", 1],
    ]);
    const order = placed(
      await placeOrder(
        aMember,
        confirm(await getCheckout(aMember), {
          [alfa]: "platform",
          [beta]: "platform",
        }),
      ),
    );
    // Alfa 24.20 + Beta 25.00 + 21 % = 30.25 → 54.45 by card.
    expect(order.platformGrossCents).toBe(5445);
    const betaSub = order.subOrders.find((s) => s.supplierOrgId === beta)!;
    await owner
      .update(subOrders)
      .set({ status: "cancelled", cancelReason: "test" })
      .where(eq(subOrders.id, betaSub.id));

    await payOrder(aOwner, { orderId: order.id });
    let rows = await paymentsOf(order.id);
    expect(rows.map((r) => r.amountCents)).toEqual([5445, 2420]);

    // The worker marked the 24.20 attempt failed (D11-B2d): the next click starts another one.
    await owner
      .update(payments)
      .set({ status: "failed" })
      .where(eq(payments.id, rows[1]!.id));
    await payOrder(aOwner, { orderId: order.id });
    rows = await paymentsOf(order.id);
    expect(rows.map((r) => [r.amountCents, r.status])).toEqual([
      [5445, "pending"],
      [2420, "failed"],
      [2420, "pending"],
    ]);
  });

  it("a payment the gateway already took (the worker has not recorded it yet) → 409 NOTHING_TO_PAY, no new attempt", async () => {
    const order = await cardOrder();
    const [first] = await paymentsOf(order.id);
    gateway.payWithCard(first!.providerRef!, TEST_CARDS.success);
    await expect(payOrder(aOwner, { orderId: order.id })).rejects.toEqual(
      nothingToPay,
    );
    expect(await paymentsOf(order.id)).toHaveLength(1);
  });

  it("nothing to pay — a direct-only order, an order already paid → 409 NOTHING_TO_PAY, no payment row", async () => {
    await fill(aOwner, [["BE-1", 1]]);
    const direct = placed(
      await placeOrder(
        aOwner,
        confirm(await getCheckout(aOwner), { [beta]: "direct" }),
      ),
    );
    expect(direct.paymentRedirectUrl).toBeNull();
    await expect(payOrder(aOwner, { orderId: direct.id })).rejects.toEqual(
      nothingToPay,
    );
    expect(await paymentsOf(direct.id)).toEqual([]);

    // Paid: what the worker writes on payment.succeeded (D11-B2d); the owner stands in for it here.
    const paid = await cardOrder();
    const [attempt] = await paymentsOf(paid.id);
    await owner
      .update(payments)
      .set({ status: "succeeded" })
      .where(eq(payments.id, attempt!.id));
    await owner.insert(orderPayments).values({
      orderId: paid.id,
      buyerOrgId: buyerA,
      type: "receipt",
      amountCents: attempt!.amountCents,
      paymentId: attempt!.id,
    });
    await expect(payOrder(aOwner, { orderId: paid.id })).rejects.toEqual(
      nothingToPay,
    );
    expect(await paymentsOf(paid.id)).toHaveLength(1);
  });

  it("another buyer's order or an unknown one → not found; nothing written", async () => {
    const order = await cardOrder();
    await expect(
      payOrder(bOwner, { orderId: order.id }),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      payOrder(aOwner, { orderId: randomUUID() }),
    ).rejects.toBeInstanceOf(NotFound);
    expect(await paymentsOf(order.id)).toHaveLength(1);
  });
});

// ───────────────────────── payment events: the worker (D11-B2d) ─────────────────────────

describe("payment events: the worker asks the gateway and books what it says", () => {
  const paymentsOf = (orderId: string) =>
    owner
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(payments.createdAt);
  const receiptsOf = (orderId: string) =>
    owner
      .select()
      .from(orderPayments)
      .where(eq(orderPayments.orderId, orderId));
  const statusOf = async (orderId: string) =>
    (
      await owner
        .select({ s: orders.paymentStatus })
        .from(orders)
        .where(eq(orders.id, orderId))
    )[0]!.s;
  /** An order of buyer A: Alfa by card (24.20), and Beta direct when asked. */
  const cardOrder = async (withDirect = false) => {
    await fill(aMember, [
      ["AL-1", 2],
      ...(withDirect ? [["BE-1", 1] as [string, number]] : []),
    ]);
    const modes: Record<string, PurchaseMode> = { [alfa]: "platform" };
    if (withDirect) modes[beta] = "direct";
    return placed(
      await placeOrder(aMember, confirm(await getCheckout(aMember), modes)),
    );
  };
  /** The buyer enters a test card on the gateway's page; answers the gateway's payment id. */
  const payWith = async (orderId: string, card: string) => {
    const [attempt] = await paymentsOf(orderId);
    gateway.payWithCard(attempt!.providerRef!, card);
    return attempt!.providerRef!;
  };
  const newEventId = () => `evt_test${randomBytes(6).toString("hex")}`;

  it("paid: the attempt `succeeded`, one receipt of its amount + audit, the order paid; the CARD sub-order's e-mail and submission are enqueued — the direct one's not again", async () => {
    const order = await cardOrder(true);
    const card = order.subOrders.find((s) => s.mode === "platform")!;
    const direct = order.subOrders.find((s) => s.mode === "direct")!;
    const gatewayId = await payWith(order.id, TEST_CARDS.success);

    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("succeeded");

    const [attempt] = await paymentsOf(order.id);
    expect(attempt).toMatchObject({
      status: "succeeded",
      providerRef: gatewayId,
    });
    const receipts = await receiptsOf(order.id);
    expect(
      receipts.map((r) => [
        r.type,
        r.amountCents,
        r.paymentId,
        r.recordedByUserId,
      ]),
    ).toEqual([["receipt", 2420, attempt!.id, null]]);
    const audit = await owner
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, attempt!.id));
    expect(audit).toEqual([
      expect.objectContaining({
        action: "payment.receipt",
        entityType: "payment",
        actorUserId: null,
        after: expect.objectContaining({ amountCents: 2420, currency: "EUR" }),
      }),
    ]);
    expect(await statusOf(order.id)).toBe("paid");
    const [sub] = await owner
      .select({ s: subOrders.orderPaymentStatus })
      .from(subOrders)
      .where(eq(subOrders.id, card.id));
    expect(sub!.s).toBe("paid");

    expect(await jobs("email.send", "id", card.id)).toEqual([
      { template: "supplier-new-sub-order", id: card.id },
    ]);
    expect(await jobs("supplier.submit", "subOrderId", card.id)).toHaveLength(
      1,
    );
    // The direct sub-order's jobs come from the checkout only (one each).
    expect(await jobs("email.send", "id", direct.id)).toHaveLength(1);
    expect(await jobs("supplier.submit", "subOrderId", direct.id)).toHaveLength(
      1,
    );
  });

  it("the same event again (retry / admin replay) → `duplicate`; another event of a recorded payment → `already_recorded`: nothing booked or sent twice", async () => {
    const order = await cardOrder();
    const card = order.subOrders[0]!;
    const gatewayId = await payWith(order.id, TEST_CARDS.success);
    const eventId = newEventId();
    expect(await processPaymentEvent({ eventId, paymentId: gatewayId })).toBe(
      "succeeded",
    );
    expect(await processPaymentEvent({ eventId, paymentId: gatewayId })).toBe(
      "duplicate",
    );
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("already_recorded");
    expect(await receiptsOf(order.id)).toHaveLength(1);
    expect(await jobs("supplier.submit", "subOrderId", card.id)).toHaveLength(
      1,
    );
    expect(await jobs("email.send", "id", card.id)).toHaveLength(1);
  });

  it('declined: the attempt `failed`, nothing booked, nothing sent; "Platite" then starts a new attempt', async () => {
    const order = await cardOrder();
    const gatewayId = await payWith(order.id, TEST_CARDS.declined);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("failed");
    expect((await paymentsOf(order.id)).map((p) => p.status)).toEqual([
      "failed",
    ]);
    expect(await receiptsOf(order.id)).toEqual([]);
    expect(await statusOf(order.id)).toBe("unpaid");
    expect(
      await jobs("supplier.submit", "subOrderId", order.subOrders[0]!.id),
    ).toEqual([]);

    await payOrder(aOwner, { orderId: order.id });
    expect((await paymentsOf(order.id)).map((p) => p.status)).toEqual([
      "failed",
      "pending",
    ]);
  });

  it("an event before the card was entered → `waiting`, nothing changes; the real one later books normally", async () => {
    const order = await cardOrder();
    const [attempt] = await paymentsOf(order.id);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: attempt!.providerRef!,
      }),
    ).toBe("waiting");
    expect((await paymentsOf(order.id))[0]!.status).toBe("pending");
    await payWith(order.id, TEST_CARDS.success);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: attempt!.providerRef!,
      }),
    ).toBe("succeeded");
  });

  it("a job the gateway does not back (unknown id, or a payment that is not ours) → `unknown_payment`, nothing written", async () => {
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: "pay_doesnotexist",
      }),
    ).toBe("unknown_payment");
    const foreign = gateway.createPayment(
      {
        amountCents: 100,
        currency: "EUR",
        reference: randomUUID(),
        returnUrl: "http://localhost/r",
        callbackUrl: "http://localhost/c",
        description: "not ours",
      },
      randomUUID(),
    );
    gateway.payWithCard(foreign.id, TEST_CARDS.success);
    const eventId = newEventId();
    expect(await processPaymentEvent({ eventId, paymentId: foreign.id })).toBe(
      "unknown_payment",
    );
    expect(
      await owner
        .select()
        .from(paymentEvents)
        .where(eq(paymentEvents.providerEventId, eventId)),
    ).toEqual([]);
  });

  it("the gateway answers for another id than asked, or a reference that is not one of our ids → `unknown_payment`", async () => {
    const order = await cardOrder();
    const [attempt] = await paymentsOf(order.id);
    const real = (await httpPaymentProvider.getPayment(attempt!.providerRef!))!;
    const anyId = { getPayment: async () => real };
    expect(
      await processPaymentEvent(
        { eventId: newEventId(), paymentId: "pay_askedforthis" },
        { provider: anyId },
      ),
    ).toBe("unknown_payment");
    const notUuid = {
      getPayment: async () => ({ ...real, reference: "not-a-uuid" }),
    };
    expect(
      await processPaymentEvent(
        { eventId: newEventId(), paymentId: real.id },
        { provider: notUuid },
      ),
    ).toBe("unknown_payment");
    expect((await paymentsOf(order.id))[0]!.status).toBe("pending");
  });

  it("a card part cancelled before payment: paying the rest submits only the live part; paying the old full attempt leaves the order `refund_due`, submits the live part and enqueues the refund", async () => {
    const twoCards = async () => {
      await fill(aMember, [
        ["AL-1", 2],
        ["BE-1", 1],
      ]);
      const order = placed(
        await placeOrder(
          aMember,
          confirm(await getCheckout(aMember), {
            [alfa]: "platform",
            [beta]: "platform",
          }),
        ),
      );
      const alfaSub = order.subOrders.find((s) => s.supplierOrgId === alfa)!;
      const betaSub = order.subOrders.find((s) => s.supplierOrgId === beta)!;
      await owner
        .update(subOrders)
        .set({ status: "cancelled", cancelReason: "test" })
        .where(eq(subOrders.id, betaSub.id));
      return { order, alfaSub, betaSub };
    };

    // The buyer pays what is left (24.20): a new attempt, paid → the order is paid; Beta's part is not sent.
    const rest = await twoCards();
    await payOrder(aOwner, { orderId: rest.order.id });
    const [, restAttempt] = await paymentsOf(rest.order.id);
    expect(restAttempt!.amountCents).toBe(2420);
    gateway.payWithCard(restAttempt!.providerRef!, TEST_CARDS.success);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: restAttempt!.providerRef!,
      }),
    ).toBe("succeeded");
    expect(await statusOf(rest.order.id)).toBe("paid");
    expect(
      await jobs("supplier.submit", "subOrderId", rest.alfaSub.id),
    ).toHaveLength(1);
    expect(
      await jobs("supplier.submit", "subOrderId", rest.betaSub.id),
    ).toEqual([]);
    expect(await jobs("email.send", "id", rest.betaSub.id)).toEqual([]);

    // The buyer pays the checkout's full attempt (54.45) in a tab left open: booked, but more than is due.
    const full = await twoCards();
    const [fullAttempt] = await paymentsOf(full.order.id);
    expect(fullAttempt!.amountCents).toBe(5445);
    gateway.payWithCard(fullAttempt!.providerRef!, TEST_CARDS.success);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: fullAttempt!.providerRef!,
      }),
    ).toBe("succeeded");
    expect(await statusOf(full.order.id)).toBe("refund_due");
    // Alfa's part is covered (D12-B1 part 3): it goes to Alfa; Beta's cancelled part does not; the excess goes back.
    expect(
      await jobs("supplier.submit", "subOrderId", full.alfaSub.id),
    ).toHaveLength(1);
    expect(
      await jobs("supplier.submit", "subOrderId", full.betaSub.id),
    ).toEqual([]);
    expect(await jobs("payment.refund", "orderId", full.order.id)).toEqual([
      { orderId: full.order.id },
    ]);
  });

  it("the gateway's payment is not the one we started (other amount, or another gateway id for our reference) → `mismatch`: event kept, nothing booked", async () => {
    const order = await cardOrder();
    const gatewayId = await payWith(order.id, TEST_CARDS.success);
    const real = (await httpPaymentProvider.getPayment(gatewayId))!;

    const otherAmount = {
      getPayment: async () => ({ ...real, amountCents: real.amountCents + 1 }),
    };
    const eventId = newEventId();
    expect(
      await processPaymentEvent(
        { eventId, paymentId: gatewayId },
        { provider: otherAmount },
      ),
    ).toBe("mismatch");
    const otherId = {
      getPayment: async () => ({ ...real, id: "pay_somebodyelse" }),
    };
    expect(
      await processPaymentEvent(
        { eventId: newEventId(), paymentId: "pay_somebodyelse" },
        { provider: otherId },
      ),
    ).toBe("mismatch");

    expect((await paymentsOf(order.id))[0]!.status).toBe("pending");
    expect(await receiptsOf(order.id)).toEqual([]);
    expect(
      await owner
        .select({ type: paymentEvents.type })
        .from(paymentEvents)
        .where(eq(paymentEvents.providerEventId, eventId)),
    ).toEqual([{ type: "payment.succeeded" }]);
  });

  it("a second successful payment for a paid order → `second_success`: not booked (one `succeeded` per order)", async () => {
    const order = await cardOrder();
    const gatewayId = await payWith(order.id, TEST_CARDS.success);
    await processPaymentEvent({ eventId: newEventId(), paymentId: gatewayId });

    // A second attempt that was also paid at the gateway (e.g. an old tab): the owner stands in for the web here.
    const [second] = await owner
      .insert(payments)
      .values({
        orderId: order.id,
        buyerOrgId: buyerA,
        idempotencyKey: randomUUID(),
        amountCents: 2420,
        status: "pending",
      })
      .returning();
    const paid = gateway.createPayment(
      {
        amountCents: 2420,
        currency: "EUR",
        reference: second!.id,
        returnUrl: "http://localhost/r",
        callbackUrl: "http://localhost/c",
        description: order.number,
      },
      second!.idempotencyKey,
    );
    gateway.payWithCard(paid.id, TEST_CARDS.success);
    expect(
      await processPaymentEvent({ eventId: newEventId(), paymentId: paid.id }),
    ).toBe("second_success");
    expect((await paymentsOf(order.id)).map((p) => p.status).sort()).toEqual([
      "pending",
      "succeeded",
    ]);
    expect(await receiptsOf(order.id)).toHaveLength(1);
  });

  it("the gateway does not answer → the job throws (pg-boss retries it); nothing written", async () => {
    const order = await cardOrder();
    const gatewayId = await payWith(order.id, TEST_CARDS.success);
    vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(hanging)}/gateway`);
    try {
      await expect(
        processPaymentEvent({ eventId: newEventId(), paymentId: gatewayId }),
      ).rejects.toBeInstanceOf(GatewayError);
    } finally {
      vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(mock)}/gateway`);
    }
    expect(await receiptsOf(order.id)).toEqual([]);
  });

  // ───────────── refunds (D12-B1 part 3) ─────────────

  const refundsOf = (orderId: string) =>
    owner
      .select({
        type: orderPayments.type,
        amountCents: orderPayments.amountCents,
        bankReference: orderPayments.bankReference,
        paymentId: orderPayments.paymentId,
        recordedByUserId: orderPayments.recordedByUserId,
      })
      .from(orderPayments)
      .where(
        and(
          eq(orderPayments.orderId, orderId),
          eq(orderPayments.type, "refund"),
        ),
      );
  /** Alfa (24.20) and Beta (30.25), both by card: 54.45. */
  const twoCardOrder = async () => {
    await fill(aMember, [
      ["AL-1", 2],
      ["BE-1", 1],
    ]);
    const order = placed(
      await placeOrder(
        aMember,
        confirm(await getCheckout(aMember), {
          [alfa]: "platform",
          [beta]: "platform",
        }),
      ),
    );
    return {
      order,
      alfaSub: order.subOrders.find((s) => s.supplierOrgId === alfa)!,
      betaSub: order.subOrders.find((s) => s.supplierOrgId === beta)!,
    };
  };
  /** Paid by card and recorded; answers the gateway's payment id. */
  const paidAndRecorded = async (orderId: string) => {
    const gatewayId = await payWith(orderId, TEST_CARDS.success);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("succeeded");
    return gatewayId;
  };
  const cancelSub = (who: Actor, subOrderId: string) =>
    withTx(who, (tx) =>
      transitionSubOrder(tx, who, {
        subOrderId,
        event: "cancel",
        reason: "Ne treba nam više",
      }),
    );
  const betaOwner: Actor = {
    userId: `u_${beta}`,
    orgId: beta,
    orgType: "supplier",
    role: "owner",
  };

  it("refund: the buyer cancels a paid card part → the job asks the gateway for exactly that part → its event records it once; the order is paid again", async () => {
    const { order, betaSub } = await twoCardOrder();
    const gatewayId = await paidAndRecorded(order.id);
    const [attempt] = await paymentsOf(order.id);

    await cancelSub(aMember, betaSub.id);
    expect(await statusOf(order.id)).toBe("refund_due");
    expect(await jobs("payment.refund", "orderId", order.id)).toHaveLength(1);

    expect(await processPaymentRefund({ orderId: order.id })).toBe("requested");
    const atGateway = gateway.getPayment(gatewayId)!;
    expect(atGateway.refundedCents).toBe(3025);
    expect(atGateway.refunds).toHaveLength(1);
    // The job runs again before the refund's event is recorded: the gateway already paid it, nothing more is asked.
    expect(await processPaymentRefund({ orderId: order.id })).toBe(
      "nothing_due",
    );
    expect(gateway.getPayment(gatewayId)!.refunds).toHaveLength(1);
    expect(await refundsOf(order.id)).toEqual([]);
    expect(await statusOf(order.id)).toBe("refund_due");

    const eventId = newEventId();
    expect(await processPaymentEvent({ eventId, paymentId: gatewayId })).toBe(
      "refunded",
    );
    expect(await refundsOf(order.id)).toEqual([
      {
        type: "refund",
        amountCents: 3025,
        bankReference: atGateway.refunds[0]!.id,
        paymentId: attempt!.id,
        recordedByUserId: null,
      },
    ]);
    expect((await paymentsOf(order.id))[0]).toMatchObject({
      status: "succeeded",
      refundedCents: 3025,
    });
    const audit = await owner
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.entityId, attempt!.id),
          eq(schema.auditLog.action, "payment.refund"),
        ),
      );
    expect(audit).toEqual([
      expect.objectContaining({
        entityType: "payment",
        actorUserId: null,
        after: expect.objectContaining({
          refundId: atGateway.refunds[0]!.id,
          amountCents: 3025,
          currency: "EUR",
        }),
      }),
    ]);
    expect(await statusOf(order.id)).toBe("paid");

    // The same event, another event, and the job once more: nothing twice.
    expect(await processPaymentEvent({ eventId, paymentId: gatewayId })).toBe(
      "duplicate",
    );
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("already_recorded");
    expect(await processPaymentRefund({ orderId: order.id })).toBe(
      "nothing_due",
    );
    expect(await refundsOf(order.id)).toHaveLength(1);
    expect(gateway.getPayment(gatewayId)!.refunds).toHaveLength(1);
  });

  it("refund: two parts cancelled one after the other → two refunds of their own (a new key once the first is made)", async () => {
    const { order, alfaSub, betaSub } = await twoCardOrder();
    const gatewayId = await paidAndRecorded(order.id);

    await cancelSub(aMember, betaSub.id);
    expect(await processPaymentRefund({ orderId: order.id })).toBe("requested");
    await cancelSub(aMember, alfaSub.id);
    // The first refund's event is not recorded yet: the job asks only for what the gateway still holds beyond it.
    expect(await processPaymentRefund({ orderId: order.id })).toBe("requested");
    expect(
      gateway.getPayment(gatewayId)!.refunds.map((r) => r.amountCents),
    ).toEqual([3025, 2420]);

    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("refunded");
    expect(
      (await refundsOf(order.id)).map((r) => r.amountCents).sort(),
    ).toEqual([2420, 3025]);
    expect((await paymentsOf(order.id))[0]!.refundedCents).toBe(5445);
    expect(await statusOf(order.id)).toBe("not_applicable");
  });

  it("refund: everything cancelled → the whole payment goes back; the order is `not_applicable`", async () => {
    const order = await cardOrder();
    const gatewayId = await paidAndRecorded(order.id);
    await cancelSub(aMember, order.subOrders[0]!.id);
    expect(await statusOf(order.id)).toBe("refund_due");

    expect(await processPaymentRefund({ orderId: order.id })).toBe("requested");
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("refunded");
    expect((await refundsOf(order.id)).map((r) => r.amountCents)).toEqual([
      2420,
    ]);
    expect((await paymentsOf(order.id))[0]!.refundedCents).toBe(2420);
    expect(await statusOf(order.id)).toBe("not_applicable");
  });

  it("refund: two jobs at once make ONE refund at the gateway; two events at once record it ONCE", async () => {
    const { order, betaSub } = await twoCardOrder();
    const gatewayId = await paidAndRecorded(order.id);
    await cancelSub(aMember, betaSub.id);

    const outcomes = await Promise.all([
      processPaymentRefund({ orderId: order.id }),
      processPaymentRefund({ orderId: order.id }),
    ]);
    // Either both sent the same key (same refund) or the second saw it done.
    for (const outcome of outcomes) {
      expect(["requested", "nothing_due"]).toContain(outcome);
    }
    expect(gateway.getPayment(gatewayId)!.refunds).toHaveLength(1);
    expect(gateway.getPayment(gatewayId)!.refundedCents).toBe(3025);

    const recorded = await Promise.all([
      processPaymentEvent({ eventId: newEventId(), paymentId: gatewayId }),
      processPaymentEvent({ eventId: newEventId(), paymentId: gatewayId }),
    ]);
    expect(recorded.sort()).toEqual(["already_recorded", "refunded"]);
    expect(await refundsOf(order.id)).toHaveLength(1);
    expect(await statusOf(order.id)).toBe("paid");
  });

  it("refund: the supplier cancels while the buyer is paying the full amount → the payment books, the live part goes out, the excess goes back", async () => {
    const { order, alfaSub, betaSub } = await twoCardOrder();
    // The buyer is on the card page (payment `pending`); the supplier may still cancel its part.
    await cancelSub(betaOwner, betaSub.id);
    expect(await statusOf(order.id)).toBe("unpaid");
    expect(await jobs("payment.refund", "orderId", order.id)).toEqual([]);

    const gatewayId = await payWith(order.id, TEST_CARDS.success);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("succeeded");
    expect(await statusOf(order.id)).toBe("refund_due");
    expect(
      await jobs("supplier.submit", "subOrderId", alfaSub.id),
    ).toHaveLength(1);
    expect(await jobs("supplier.submit", "subOrderId", betaSub.id)).toEqual([]);
    expect(await jobs("payment.refund", "orderId", order.id)).toHaveLength(1);

    // While the excess is still due back, Alfa's covered part really goes out: submitted, and its e-mail sent.
    await processSupplierSubmit({ subOrderId: alfaSub.id });
    const [submitted] = await owner
      .select({ s: subOrders.supplierSubmission })
      .from(subOrders)
      .where(eq(subOrders.id, alfaSub.id));
    expect(submitted!.s).toBe("accepted");
    await processEmailSend({
      template: "supplier-new-sub-order",
      id: alfaSub.id,
    });
    const mailpit = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
    const found = (await (
      await fetch(
        `${mailpit}/search?query=${encodeURIComponent(`to:"${alfa}@example.test" subject:"${alfaSub.number}"`)}`,
      )
    ).json()) as { messages: { ID: string }[] };
    expect(found.messages).toHaveLength(1);
    await fetch(`${mailpit}/messages`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ IDs: found.messages.map((m) => m.ID) }),
    });

    expect(await processPaymentRefund({ orderId: order.id })).toBe("requested");
    expect(gateway.getPayment(gatewayId)!.refundedCents).toBe(3025);
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("refunded");
    expect(await statusOf(order.id)).toBe("paid");
  });

  it("refund job: not `refund_due`, an unknown order, a gateway payment that is not ours → nothing asked of the gateway", async () => {
    const asked: number[] = [];
    const spy = {
      ...httpPaymentProvider,
      refundPayment: async (id: string, cents: number, key: string) => {
        asked.push(cents);
        return httpPaymentProvider.refundPayment(id, cents, key);
      },
    };
    const paidOrder = await cardOrder();
    const gatewayId = await paidAndRecorded(paidOrder.id);
    expect(
      await processPaymentRefund({ orderId: paidOrder.id }, { provider: spy }),
    ).toBe("nothing_due");
    expect(
      await processPaymentRefund({ orderId: randomUUID() }, { provider: spy }),
    ).toBe("unknown_order");

    await cancelSub(aMember, paidOrder.subOrders[0]!.id);
    const real = (await httpPaymentProvider.getPayment(gatewayId))!;
    for (const lie of [
      { ...real, amountCents: real.amountCents + 1 },
      { ...real, reference: randomUUID() },
      { ...real, status: "declined" as const },
    ]) {
      expect(
        await processPaymentRefund(
          { orderId: paidOrder.id },
          { provider: { ...spy, getPayment: async () => lie } },
        ),
      ).toBe("mismatch");
    }
    expect(asked).toEqual([]);
    expect(gateway.getPayment(gatewayId)!.refunds).toEqual([]);
  });

  it("refund event: refunds that do not add up to the gateway's total → `refund_mismatch`, nothing recorded", async () => {
    const order = await cardOrder();
    const gatewayId = await paidAndRecorded(order.id);
    const real = (await httpPaymentProvider.getPayment(gatewayId))!;
    const odd = {
      getPayment: async () => ({
        ...real,
        refundedCents: 0,
        refunds: [
          {
            id: "re_notadded",
            status: "succeeded" as const,
            amountCents: 100,
            currency: "EUR" as const,
          },
        ],
      }),
    };
    expect(
      await processPaymentEvent(
        { eventId: newEventId(), paymentId: gatewayId },
        { provider: odd },
      ),
    ).toBe("refund_mismatch");
    expect(await refundsOf(order.id)).toEqual([]);
    expect((await paymentsOf(order.id))[0]!.refundedCents).toBe(0);
  });

  it("refund job: the gateway does not answer → it throws (pg-boss retries); nothing asked", async () => {
    const order = await cardOrder();
    const gatewayId = await paidAndRecorded(order.id);
    await cancelSub(aMember, order.subOrders[0]!.id);
    vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(hanging)}/gateway`);
    try {
      await expect(
        processPaymentRefund({ orderId: order.id }),
      ).rejects.toBeInstanceOf(GatewayError);
    } finally {
      vi.stubEnv("PAYMENT_GATEWAY_URL", `${urlOf(mock)}/gateway`);
    }
    expect(gateway.getPayment(gatewayId)!.refunds).toEqual([]);
  });
});

// ───────────────────────── the gateway's other test cards (D16-B1; the cards: D15-A2) ─────────────────────────

describe("the gateway's other test cards: 3-D Secure, insufficient funds, processing error, timeout", () => {
  const paymentsOf = (orderId: string) =>
    owner
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(payments.createdAt);
  const statusOf = async (orderId: string) =>
    (
      await owner
        .select({ s: orders.paymentStatus })
        .from(orders)
        .where(eq(orders.id, orderId))
    )[0]!.s;
  /** What the order screens read (payment.view): the buyer's own attempts with their reasons. */
  const attemptsSeenBy = async (orderId: string) =>
    (
      await withTx(aOwner, (tx) => getOrderPayments(tx, aOwner, { orderId }))
    ).attempts.map((a) => [a.status, a.failureCode]);
  /** An order of buyer A with Alfa by card; the checkout already sent the buyer to the gateway (`deps`). */
  const cardOrder = async (deps = {}) => {
    await fill(aMember, [["AL-1", 2]]);
    return placed(
      await placeOrder(
        aMember,
        confirm(await getCheckout(aMember), { [alfa]: "platform" }),
        deps,
      ),
    );
  };
  const newEventId = () => `evt_test${randomBytes(6).toString("hex")}`;

  it("insufficient funds, a processing error, a plain declined card: the attempt `failed` WITH the gateway's reason, the buyer reads it, „Platite ponovo“ starts a new attempt", async () => {
    for (const [card, reason] of [
      [TEST_CARDS.insufficientFunds, "insufficient_funds"],
      [TEST_CARDS.processingError, "processing_error"],
      [TEST_CARDS.declined, "card_declined"],
    ] as const) {
      const order = await cardOrder();
      const [attempt] = await paymentsOf(order.id);
      expect(gateway.payWithCard(attempt!.providerRef!, card)).toMatchObject({
        outcome: "completed",
        status: "declined",
      });
      expect(
        await processPaymentEvent({
          eventId: newEventId(),
          paymentId: attempt!.providerRef!,
        }),
      ).toBe("failed");
      expect(await attemptsSeenBy(order.id)).toEqual([["failed", reason]]);
      expect(await statusOf(order.id)).toBe("unpaid");

      await payOrder(aOwner, { orderId: order.id });
      expect(await attemptsSeenBy(order.id)).toEqual([
        ["failed", reason],
        ["pending", null],
      ]);
    }
  });

  it("3-D Secure approved: while the challenge is open nothing is booked and „Platite“ answers the SAME page; after the approval the order is paid", async () => {
    const order = await cardOrder();
    const [attempt] = await paymentsOf(order.id);
    const gatewayId = attempt!.providerRef!;
    expect(gateway.payWithCard(gatewayId, TEST_CARDS.threeDSecure)).toEqual({
      outcome: "challenge",
    });

    // An event now (a replay; the gateway itself sends none yet) changes nothing.
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("waiting");
    // The buyer closed the bank's page and pressed „Platite“ again: back to the same challenge, no second attempt.
    expect(await payOrder(aOwner, { orderId: order.id })).toEqual({
      status: "redirect",
      redirectUrl: gateway.getPayment(gatewayId)!.hostedUrl,
    });
    expect(await attemptsSeenBy(order.id)).toEqual([["pending", null]]);

    expect(gateway.completeChallenge(gatewayId, "approve")).toMatchObject({
      outcome: "completed",
      status: "succeeded",
    });
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("succeeded");
    expect(await attemptsSeenBy(order.id)).toEqual([["succeeded", null]]);
    expect(await statusOf(order.id)).toBe("paid");
  });

  it("3-D Secure not passed: the attempt `failed` with `authentication_failed`, nothing booked", async () => {
    const order = await cardOrder();
    const [attempt] = await paymentsOf(order.id);
    const gatewayId = attempt!.providerRef!;
    gateway.payWithCard(gatewayId, TEST_CARDS.threeDSecure);
    expect(gateway.completeChallenge(gatewayId, "fail")).toMatchObject({
      outcome: "completed",
      status: "declined",
    });
    expect(
      await processPaymentEvent({
        eventId: newEventId(),
        paymentId: gatewayId,
      }),
    ).toBe("failed");
    expect(await attemptsSeenBy(order.id)).toEqual([
      ["failed", "authentication_failed"],
    ]);
    expect(await statusOf(order.id)).toBe("unpaid");
  });

  it("timeout: while the bank has not answered, „Platite“ picks up the SAME attempt (never a second payment) and an event waits; then `failed` with `timeout`", async () => {
    // The gateway's timer shortened (10 s in the real one); the same gateway code otherwise.
    const slowBank = createGateway({
      publicUrl: "http://gateway.test",
      webhookSecret: "w".repeat(32),
      log: silent,
      processingTimeoutMs: 200,
      fetch: async () => new Response(null, { status: 200 }),
    });
    const viaSlowBank: PaymentProvider = {
      ...httpPaymentProvider,
      createPayment: async (request, key) =>
        slowBank.createPayment({ ...request, currency: "EUR" }, key),
      getPayment: async (id) => slowBank.getPayment(id) ?? null,
    };
    const order = await cardOrder({ provider: viaSlowBank });
    const [attempt] = await paymentsOf(order.id);
    const gatewayId = attempt!.providerRef!;
    expect(slowBank.payWithCard(gatewayId, TEST_CARDS.timeout)).toMatchObject({
      outcome: "processing",
    });

    expect(
      await payOrder(aOwner, { orderId: order.id }, { provider: viaSlowBank }),
    ).toEqual({
      status: "redirect",
      redirectUrl: slowBank.getPayment(gatewayId)!.hostedUrl,
    });
    expect(
      await processPaymentEvent(
        { eventId: newEventId(), paymentId: gatewayId },
        { provider: viaSlowBank },
      ),
    ).toBe("waiting");
    expect(await attemptsSeenBy(order.id)).toEqual([["pending", null]]);

    // The bank's answer comes later: the gateway declines the payment with `timeout` and sends payment.failed.
    await vi.waitFor(
      () => expect(slowBank.getPayment(gatewayId)!.status).toBe("declined"),
      { timeout: 3_000, interval: 50 },
    );
    expect(
      await processPaymentEvent(
        { eventId: newEventId(), paymentId: gatewayId },
        { provider: viaSlowBank },
      ),
    ).toBe("failed");
    expect(await attemptsSeenBy(order.id)).toEqual([["failed", "timeout"]]);
    expect(await statusOf(order.id)).toBe("unpaid");
  });

  it("a reason belongs to a failed attempt only (CHECK in the database)", async () => {
    const order = await cardOrder();
    const [attempt] = await paymentsOf(order.id);
    await expect(
      owner
        .update(payments)
        .set({ failureCode: "timeout" })
        .where(eq(payments.id, attempt!.id)),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        constraint: "payments_failure_code_failed_only",
      }),
    });
  });
});

describe("createOrder: a failure after it leaves nothing behind (rollback)", () => {
  it("order, sub-orders, lines, ledger, pro-forma and every job vanish with the transaction", async () => {
    await fill(aOwner, [["AL-1", 2]]);
    const view = await getCheckout(aOwner);
    const key = randomUUID();
    let created: PlacedOrder | undefined;
    await expect(
      withTx(aOwner, async (tx) => {
        created = await createOrder(tx, aOwner, {
          source: "cart",
          idempotencyKey: key,
          requestHash: "h",
          deliveryLocationId: loc.a!,
          groups: [
            {
              supplierOrgId: alfa,
              supplierName: "Alfa d.o.o.",
              mode: "platform",
              lines: view.groups[0]!.lines,
            },
          ],
        });
        throw new Error("forced failure after createOrder");
      }),
    ).rejects.toThrow("forced failure");
    expect(created).toBeDefined();
    const [subId] = created!.subOrders.map((s) => s.id);
    expect(
      await owner.select().from(orders).where(eq(orders.id, created!.id)),
    ).toEqual([]);
    expect(
      await owner.select().from(subOrders).where(eq(subOrders.id, subId!)),
    ).toEqual([]);
    expect(
      await owner
        .select()
        .from(orderLines)
        .where(eq(orderLines.subOrderId, subId!)),
    ).toEqual([]);
    expect(
      await owner
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.subOrderId, subId!)),
    ).toEqual([]);
    expect(
      await owner
        .select()
        .from(proformaInvoices)
        .where(eq(proformaInvoices.orderId, created!.id)),
    ).toEqual([]);
    expect(await jobs("email.send", "id", created!.id)).toEqual([]);
    expect(await jobs("email.send", "id", subId!)).toEqual([]);
    expect(await cartOf(buyerA)).toEqual(["AL-1×2"]);
  });
});

// ───────────────────────── status e-mails (D12-B1 part 4) ─────────────────────────

describe("sub-order status e-mails: enqueued with the change, sent to the other side", () => {
  const mailpitApi = `http://${new URL(env.SMTP_URL).hostname}:8025/api/v1`;
  const mailIds: string[] = [];
  type Mail = { subject: string; text: string };
  /** The mails to a company about one sub-order (its number is in every subject). */
  const mailsAbout = async (orgId: string, number: string): Promise<Mail[]> => {
    const query = encodeURIComponent(
      `to:"${orgId}@example.test" subject:"${number}"`,
    );
    const found = (await (
      await fetch(`${mailpitApi}/search?query=${query}`)
    ).json()) as { messages: { ID: string }[] };
    const mails: Mail[] = [];
    for (const { ID } of found.messages) {
      mailIds.push(ID);
      const full = (await (
        await fetch(`${mailpitApi}/message/${ID}`)
      ).json()) as { Subject: string; Text: string };
      mails.push({ subject: full.Subject, text: full.Text });
    }
    return mails;
  };
  const betaOwner: Actor = {
    userId: `u_${beta}`,
    orgId: beta,
    orgType: "supplier",
    role: "owner",
  };
  /** The change as the screens make it, then the e-mail job it enqueued, run by the processor. */
  const change = async (
    who: Actor,
    subOrderId: string,
    event: "confirm" | "ship" | "deliver" | "cancel",
    reason = "Nemamo na stanju",
  ) => {
    await withTx(who, (tx) =>
      transitionSubOrder(
        tx,
        who,
        event === "cancel"
          ? { subOrderId, event, reason }
          : { subOrderId, event },
      ),
    );
    const [last] = await owner
      .select({ id: subOrderEvents.id })
      .from(subOrderEvents)
      .where(eq(subOrderEvents.subOrderId, subOrderId))
      .orderBy(sql`${subOrderEvents.id} desc`)
      .limit(1);
    const id = String(last!.id);
    expect(await jobs("email.send", "id", id)).toEqual([
      { template: "sub-order-status-changed", id },
    ]);
    await processEmailSend({ template: "sub-order-status-changed", id });
  };
  const order = async (modes: Record<string, PurchaseMode>) => {
    await fill(aOwner, [
      ["AL-1", 1],
      ["BE-1", 1],
    ]);
    const placedOrder = placed(
      await placeOrder(aOwner, confirm(await getCheckout(aOwner), modes)),
    );
    return {
      order: placedOrder,
      alfaSub: placedOrder.subOrders.find((s) => s.supplierOrgId === alfa)!,
      betaSub: placedOrder.subOrders.find((s) => s.supplierOrgId === beta)!,
    };
  };
  /** The card part paid and recorded, as the payment processing does it. */
  const payCard = async (orderId: string) => {
    const [attempt] = await owner
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId));
    gateway.payWithCard(attempt!.providerRef!, TEST_CARDS.success);
    expect(
      await processPaymentEvent({
        eventId: `evt_test${randomBytes(6).toString("hex")}`,
        paymentId: attempt!.providerRef!,
      }),
    ).toBe("succeeded");
  };
  const buyerName = `Kupac ${buyerA}`;

  afterAll(async () => {
    if (mailIds.length > 0) {
      await fetch(`${mailpitApi}/messages`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ IDs: [...new Set(mailIds)] }),
      });
    }
  });

  it("the supplier confirms, ships and delivers: each time the buyer is told, the supplier is not", async () => {
    const { betaSub } = await order({ [alfa]: "platform", [beta]: "direct" });
    await change(betaOwner, betaSub.id, "confirm");
    await change(betaOwner, betaSub.id, "ship");
    await change(betaOwner, betaSub.id, "deliver");

    const toBuyer = await mailsAbout(buyerA, betaSub.number);
    expect(toBuyer.map((m) => m.subject).sort()).toEqual(
      [
        `Dobavljač Beta d.o.o. je potvrdio porudžbinu ${betaSub.number}`,
        `Dobavljač Beta d.o.o. je poslao porudžbinu ${betaSub.number}`,
        `Porudžbina ${betaSub.number} je isporučena`,
      ].sort(),
    );
    expect(toBuyer[0]!.text).toContain(
      new URL(`/kupac/porudzbine?open=`, env.APP_URL).toString(),
    );
    expect(await mailsAbout(beta, betaSub.number)).toEqual([]);
  });

  it("the buyer cancels a direct part: the supplier is told why (its own page, nothing of the order); the buyer is not", async () => {
    const { order: placedOrder, betaSub } = await order({
      [alfa]: "platform",
      [beta]: "direct",
    });
    await change(aOwner, betaSub.id, "cancel", "Predomislili smo se");

    const [mail, ...more] = await mailsAbout(beta, betaSub.number);
    expect(more).toEqual([]);
    expect(mail!.subject).toBe(`Porudžbina ${betaSub.number} je otkazana`);
    for (const piece of [
      `kupac ${buyerName} je otkazao porudžbinu ${betaSub.number}`,
      "Predomislili smo se",
      "Ovu porudžbinu ne treba pripremati ni slati.",
      new URL(
        `/dobavljac/porudzbine?open=${betaSub.id}`,
        env.APP_URL,
      ).toString(),
    ]) {
      expect(mail!.text).toContain(piece);
    }
    expect(mail!.text).not.toContain(placedOrder.number + " ");
    expect(mail!.text).not.toContain("vraćen");
    expect(await mailsAbout(buyerA, betaSub.number)).toEqual([]);
  });

  it("the buyer cancels an UNPAID card part: nobody is told — the supplier never heard of it", async () => {
    const { order: placedOrder, alfaSub } = await order({
      [alfa]: "platform",
      [beta]: "direct",
    });
    // The checkout's attempt is open; the buyer may cancel once it is no longer (here: declined).
    const [attempt] = await owner
      .select()
      .from(payments)
      .where(eq(payments.orderId, placedOrder.id));
    gateway.payWithCard(attempt!.providerRef!, TEST_CARDS.declined);
    await processPaymentEvent({
      eventId: `evt_test${randomBytes(6).toString("hex")}`,
      paymentId: attempt!.providerRef!,
    });
    await change(aOwner, alfaSub.id, "cancel");
    expect(await mailsAbout(alfa, alfaSub.number)).toEqual([]);
    expect(await mailsAbout(buyerA, alfaSub.number)).toEqual([]);
  });

  it("the supplier cancels a PAID card part: the buyer is told, with the refund of its gross", async () => {
    const { order: placedOrder, alfaSub } = await order({
      [alfa]: "platform",
      [beta]: "direct",
    });
    await payCard(placedOrder.id);
    await change(alfaOwner, alfaSub.id, "cancel", "Roba oštećena");

    const [mail, ...more] = await mailsAbout(buyerA, alfaSub.number);
    expect(more).toEqual([]);
    for (const piece of [
      `dobavljač Alfa d.o.o. je otkazao svoj dio Vaše porudžbine ${placedOrder.number}`,
      "Roba oštećena",
      // formatMoney puts a no-break space before the euro sign.
      "Iznos od 12,10 € biće vraćen na karticu kojom ste platili.",
      new URL(
        `/kupac/porudzbine?open=${placedOrder.id}`,
        env.APP_URL,
      ).toString(),
    ]) {
      expect(mail!.text).toContain(piece);
    }
    expect(await mailsAbout(alfa, alfaSub.number)).toEqual([]);
  });

  it("the platform cancels a paid card part: both are told; the supplier's mail has neither the order nor the refund", async () => {
    const { order: placedOrder, alfaSub } = await order({
      [alfa]: "platform",
      [beta]: "direct",
    });
    await payCard(placedOrder.id);
    await change(
      platformAdmin,
      alfaSub.id,
      "cancel",
      "Dobavljač ne može isporučiti",
    );

    const [toBuyer] = await mailsAbout(buyerA, alfaSub.number);
    expect(toBuyer!.text).toContain(
      "platforma je otkazala dio Vaše porudžbine",
    );
    expect(toBuyer!.text).toContain("12,10 €");
    const [toSupplier, ...more] = await mailsAbout(alfa, alfaSub.number);
    expect(more).toEqual([]);
    expect(toSupplier!.text).toContain(
      `platforma je otkazala porudžbinu ${alfaSub.number} kupca ${buyerName}`,
    );
    expect(toSupplier!.text).not.toContain("12,10");
    expect(toSupplier!.text).not.toContain(placedOrder.number + " ");
  });

  it("the platform cancels an UNPAID card part: the buyer is told, with no refund; the supplier never heard of it", async () => {
    const { alfaSub } = await order({ [alfa]: "platform", [beta]: "direct" });
    await change(platformAdmin, alfaSub.id, "cancel", "Kupac je zvao");
    const [toBuyer, ...more] = await mailsAbout(buyerA, alfaSub.number);
    expect(more).toEqual([]);
    expect(toBuyer!.text).toContain(
      "platforma je otkazala dio Vaše porudžbine",
    );
    expect(toBuyer!.text).not.toContain("vraćen");
    expect(await mailsAbout(alfa, alfaSub.number)).toEqual([]);
  });

  it("nothing to tell: a malformed or unknown id, the creation event — no mail, no error", async () => {
    const { betaSub } = await order({ [alfa]: "platform", [beta]: "direct" });
    const [created] = await owner
      .select({ id: subOrderEvents.id })
      .from(subOrderEvents)
      .where(eq(subOrderEvents.subOrderId, betaSub.id));
    // Every mail to either company, whatever its subject (a creation event has no status text to put in one).
    const countTo = async (orgId: string) =>
      (
        (await (
          await fetch(
            `${mailpitApi}/search?query=${encodeURIComponent(`to:"${orgId}@example.test"`)}`,
          )
        ).json()) as { messages_count: number }
      ).messages_count;
    const total = async () => (await countTo(buyerA)) + (await countTo(beta));
    const before = await total();
    for (const id of [
      "not-a-number",
      "0",
      "-1",
      "99999999999",
      String(created!.id),
    ]) {
      await expect(
        processEmailSend({ template: "sub-order-status-changed", id }),
      ).resolves.toBeUndefined();
    }
    expect(await total()).toBe(before);
  });
});

// ───────────────────────── S1 prices (S1-B1 / S1-B2, ADR 017) ─────────────────────────

describe("S1 prices: tiers and buyer prices in the cart, the checkout and the order lines", () => {
  const betaOwner = actor(beta, "supplier");
  const AL1_TIERS = [
    { minQuantity: 10, unitPriceCents: 900 },
    { minQuantity: 50, unitPriceCents: 800 },
  ];
  const setAl1Tiers = (tiers: typeof AL1_TIERS) =>
    withTx(alfaOwner, (tx) =>
      setPriceTiers(tx, alfaOwner, { productId: p["AL-1"]!, tiers }),
    );
  const priced = () => [p["AL-1"]!, p["AL-2"]!, p["BE-1"]!];
  /** The cart line of a product: [unit price, source, price changed]. */
  const lineOf = async (who: Actor, label: string) => {
    const cart = await withTx(who, (tx) => getCart(tx, who));
    const line = cart.groups
      .flatMap((g) => g.lines)
      .find((l) => l.productId === p[label]);
    return [line!.unitPriceCents, line!.priceSource, line!.priceChanged];
  };

  beforeAll(async () => {
    await setAl1Tiers(AL1_TIERS);
    // Beta: a tier CHEAPER than A's own price — A's price still wins (it is what the two companies agreed).
    await withTx(betaOwner, (tx) =>
      setPriceTiers(tx, betaOwner, {
        productId: p["BE-1"]!,
        tiers: [{ minQuantity: 5, unitPriceCents: 1500 }],
      }),
    );
    await withTx(betaOwner, (tx) =>
      createBuyerPrice(tx, betaOwner, {
        productId: p["BE-1"]!,
        buyerOrgId: buyerA,
        unitPriceCents: 2000,
        validFrom: "2020-01-01",
        validTo: null,
      }),
    );
    // A's periods on AL-2 that are NOT valid today (written past the services: they refuse a past end date, and A has
    // no contract with Alfa).
    await owner.insert(schema.buyerPrices).values(
      [
        ["2019-01-01", "2019-12-31"],
        ["2999-01-01", null],
      ].map(([validFrom, validTo]) => ({
        productId: p["AL-2"]!,
        supplierOrgId: alfa,
        buyerOrgId: buyerA,
        unitPriceCents: 100,
        validFrom: validFrom!,
        validTo,
      })),
    );
  });

  afterAll(async () => {
    await owner
      .delete(schema.priceTiers)
      .where(inArray(schema.priceTiers.productId, priced()));
    await owner
      .delete(schema.buyerPrices)
      .where(inArray(schema.buyerPrices.productId, priced()));
  });

  it("precedence: base below the first tier, the highest tier reached, A's own price over a cheaper tier; only today's period counts; buyer B never gets A's price", async () => {
    await fill(aOwner, [
      ["AL-1", 9],
      ["AL-2", 3],
      ["BE-1", 5],
    ]);
    expect(await lineOf(aOwner, "AL-1")).toEqual([1000, "base", false]);
    expect(await lineOf(aOwner, "AL-2")).toEqual([333, "base", false]);
    expect(await lineOf(aOwner, "BE-1")).toEqual([2000, "buyer", false]);
    await fill(bOwner, [["BE-1", 5]]);
    expect(await lineOf(bOwner, "BE-1")).toEqual([1500, "tier", false]);
  });

  it("the buyer's own quantity change moves the price without „Cijena promijenjena“; a tier the supplier changes shows it", async () => {
    await fill(aOwner, [["AL-1", 6]]);
    expect(await lineOf(aOwner, "AL-1")).toEqual([1000, "base", false]);
    // Adding 4 more reaches the first tier: the seen price follows.
    await fill(aOwner, [["AL-1", 4]]);
    expect(await lineOf(aOwner, "AL-1")).toEqual([900, "tier", false]);
    const update = (quantity: number) =>
      withTx(aOwner, (tx) =>
        updateCartItem(tx, aOwner, { productId: p["AL-1"]!, quantity }),
      );
    await update(50);
    expect(await lineOf(aOwner, "AL-1")).toEqual([800, "tier", false]);
    await update(10);
    expect(await lineOf(aOwner, "AL-1")).toEqual([900, "tier", false]);
    await setAl1Tiers([{ minQuantity: 10, unitPriceCents: 850 }]);
    try {
      expect(await lineOf(aOwner, "AL-1")).toEqual([850, "tier", true]);
    } finally {
      await setAl1Tiers(AL1_TIERS);
    }
  });

  it("a tier changed after the checkout view → `changed`, nothing ordered; the fresh view has the new price", async () => {
    await fill(aOwner, [["AL-1", 10]]);
    const input = confirm(await getCheckout(aOwner), { [alfa]: "platform" });
    expect(input.groups[0]!.lines[0]!.unitPriceCents).toBe(900);
    const before = (await ordersOf(buyerA)).length;
    await setAl1Tiers([{ minQuantity: 10, unitPriceCents: 850 }]);
    try {
      const result = await placeOrder(aOwner, input);
      expect(result.status).toBe("changed");
      if (result.status !== "changed") return;
      expect(result.checkout.groups[0]!.lines[0]).toMatchObject({
        unitPriceCents: 850,
        priceSource: "tier",
        priceChanged: true,
      });
      expect((await ordersOf(buyerA)).length).toBe(before);
    } finally {
      await setAl1Tiers(AL1_TIERS);
    }
  });

  it("property: the order's net = the cart's total = Σ order lines, and every line keeps its price and source", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 1, max: 20 }),
        async (al1, al2, be1) => {
          await owner.delete(cartItems).where(eq(cartItems.buyerOrgId, buyerA));
          await fill(aOwner, [
            ["AL-1", al1],
            ["AL-2", al2],
            ["BE-1", be1],
          ]);
          const cart = await withTx(aOwner, (tx) => getCart(tx, aOwner));
          const order = placed(
            await placeOrder(
              aOwner,
              confirm(await getCheckout(aOwner), {
                [alfa]: "platform",
                [beta]: "direct",
              }),
            ),
          );
          expect(order.netCents).toBe(cart.totalCents);
          const lines = await owner
            .select({
              productId: orderLines.productId,
              unitPriceCents: orderLines.unitPriceCents,
              priceSource: orderLines.priceSource,
              lineNetCents: orderLines.lineNetCents,
            })
            .from(orderLines)
            .innerJoin(subOrders, eq(subOrders.id, orderLines.subOrderId))
            .where(eq(subOrders.orderId, order.id));
          expect(lines.reduce((sum, l) => sum + l.lineNetCents, 0)).toBe(
            cart.totalCents,
          );
          const got = Object.fromEntries(
            lines.map((l) => [l.productId, [l.unitPriceCents, l.priceSource]]),
          );
          expect(got).toEqual({
            [p["AL-1"]!]:
              al1 >= 50
                ? [800, "tier"]
                : al1 >= 10
                  ? [900, "tier"]
                  : [1000, "base"],
            [p["AL-2"]!]: [333, "base"],
            [p["BE-1"]!]: [2000, "buyer"],
          });
        },
      ),
      // Each AL-1 band comes up, whatever the random draw.
      {
        numRuns: 6,
        examples: [
          [9, 1, 1],
          [10, 3, 5],
          [50, 2, 7],
        ],
      },
    );
  });
});
