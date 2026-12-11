/**
 * Stretch S5 RFQ services (S5-B1 part 3, ADR 019) against a real, migrated Postgres with RLS on: what is stored, who
 * sees what (the buyer everything of its own, an invited supplier only its own quote, nobody else anything), the
 * refusals (policy, input, dates, location, suppliers, suspended, closed, last day passed, a second quote), closing, and
 * accepting a quote (S5-B2): the order it places, its money, its refusals, and the submission without the supplier API.
 *
 *   Buyers:    Hotel (active contract with Alfa; a location + an archived one) · Cafe (its own location)
 *   Suppliers: Alfa (owner, member; default commission) · Beta (commission 650 bps) · Sigma (suspended) ·
 *              Pendo (pending) · Self (the hotel's own company)
 * The tests run in order: later ones use the RFQs and quotes of earlier ones.
 */
import { randomBytes, randomInt } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { RfqDetail } from "@/lib/schemas/rfq";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import {
  closeRfq,
  createRfq,
  dateWindow,
  getRfq,
  listRfqSuppliers,
  listRfqs,
  submitRfqQuote,
} from "@/server/domain/rfq";
import { commissionCents } from "@/server/domain/money";
import { stopWebBoss } from "@/server/jobs/boss";
import { processSupplierSubmit } from "@/server/jobs/supplier-submit";
import type {
  CreatePaymentRequest,
  PaymentProvider,
} from "@/server/payments/gateway-client";
import { acceptRfqQuote, rfqOrderKey } from "@/server/rfq/accept-quote";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { buyerLocations, orgProfiles, rfqInvitations, rfqQuotes, rfqRequests } =
  schema;

const run = randomBytes(4).toString("hex");
const hotel = `t_rqHotel_${run}`;
const cafe = `t_rqCafe_${run}`;
const alfa = `t_rqAlfa_${run}`;
const beta = `t_rqBeta_${run}`;
const sigma = `t_rqSigma_${run}`;
const pendo = `t_rqPendo_${run}`;
const self = `t_rqSelf_${run}`;
const suppliers = [alfa, beta, sigma, pendo, self];
const orgIds = [hotel, cafe, ...suppliers];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const hotelOwner = actor(hotel, "buyer");
const hotelMember = actor(hotel, "buyer", "member");
const cafeOwner = actor(cafe, "buyer");
const alfaOwner = actor(alfa, "supplier");
const alfaMember = actor(alfa, "supplier", "member");
const betaOwner = actor(beta, "supplier");
const sigmaOwner = actor(sigma, "supplier");
const platform = actor(`t_rqP_${run}`, "platform");
const userIds = [hotelOwner, hotelMember, cafeOwner, alfaOwner].map(
  (a) => a.userId,
);

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const hotelTaxId = String(randomInt(10_000_000, 99_999_999));
const loc: Record<string, string> = {};
let today = "";
/** A date `n` days from today in Podgorica (set in beforeAll from the database clock). */
let inDays: (n: number) => string;

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}
const conflictReason = async (promise: Promise<unknown>) => {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(Conflict);
  return (error as Conflict).reason;
};
const validationFields = async (promise: Promise<unknown>) => {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(Validation);
  return Object.keys((error as Validation).fieldErrors);
};

beforeAll(async () => {
  await owner.transaction((tx) => seedSettings(tx)); // vat_rates_bps; idempotent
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
      status:
        id === sigma
          ? ("suspended" as const)
          : id === pendo
            ? ("pending" as const)
            : ("approved" as const),
      legalName: id === hotel ? "Hotel Čaplja d.o.o." : `Firma ${id}`,
      taxId:
        id === hotel || id === self
          ? hotelTaxId
          : String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  await owner.insert(schema.supplierProfiles).values([
    { organizationId: alfa, commissionOverrideBps: null },
    { organizationId: beta, commissionOverrideBps: 650 },
  ]);
  const addLocation = async (
    key: string,
    organizationId: string,
    city: string,
    archived = false,
  ) => {
    const [row] = await owner
      .insert(buyerLocations)
      .values({
        organizationId,
        label: key,
        addressLine: "Obala 1",
        city,
        postalCode: "85310",
        isDefault: !archived,
        archivedAt: archived ? now : null,
      })
      .returning({ id: buyerLocations.id });
    loc[key] = row!.id;
  };
  await addLocation("hotel", hotel, "Budva");
  await addLocation("hotelOld", hotel, "Bar", true);
  await addLocation("cafe", cafe, "Kotor");
  await owner.insert(schema.supplierAgreements).values({
    buyerOrgId: hotel,
    supplierOrgId: alfa,
    status: "active",
    requestedByUserId: hotelOwner.userId,
    decidedByUserId: alfaOwner.userId,
    decidedAt: now,
  });
  const window = await as(hotelOwner, (tx) => dateWindow(tx, 0));
  today = window.today;
  inDays = (n: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
  // The orders the accepted quotes placed (and their jobs), before the quotes they name.
  const mine = sql`select id from orders where buyer_org_id in (${ids})`;
  const subs = sql`select id from sub_orders where order_id in (${mine})`;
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
  await owner.execute(sql`delete from payments where order_id in (${mine})`);
  await owner.execute(sql`delete from sub_orders where order_id in (${mine})`);
  await owner.execute(sql`delete from orders where buyer_org_id in (${ids})`);
  await owner.execute(
    sql`delete from rfq_quotes where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from rfq_invitations where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from rfq_requests where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from supplier_agreements where buyer_org_id in (${ids})`,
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
  await ownerPool.end();
  await stopWebBoss(); // accepting a quote enqueues the order's jobs
  await closeDb();
});

const send = (a: Actor, extra: Record<string, unknown> = {}) =>
  as(a, (tx) =>
    createRfq(tx, a, {
      title: "Inox kolica za posluživanje",
      description: "Tri police, točkovi sa kočnicom",
      quantity: 10,
      unit: "piece",
      quotesDueOn: inDays(7),
      deliveryLocationId: loc.hotel!,
      supplierOrgIds: [alfa, beta],
      ...extra,
    }),
  );
const quote = (a: Actor, rfqId: string, extra: Record<string, unknown> = {}) =>
  as(a, (tx) =>
    submitRfqQuote(tx, a, {
      rfqId,
      unitPriceCents: 15_900,
      vatRateBps: 2100,
      leadTimeDays: 7,
      validUntil: inDays(30),
      ...extra,
    }),
  );
const get = (a: Actor, rfqId: string) =>
  as(a, (tx) => getRfq(tx, a, { rfqId }));

let rfq1: RfqDetail; // Alfa + Beta invited
let rfq2: RfqDetail; // Alfa + Sigma invited (Sigma is suspended later on: invited directly)

describe("listRfqSuppliers", () => {
  it("offers approved suppliers only — not pending, suspended or the buyer's own company — with the contract flag", async () => {
    const options = (
      await as(hotelMember, (tx) => listRfqSuppliers(tx, hotelMember))
    ).filter((o) => suppliers.includes(o.orgId));
    expect(options).toEqual(
      [
        { orgId: alfa, name: `Firma ${alfa}`, hasActiveContract: true },
        { orgId: beta, name: `Firma ${beta}`, hasActiveContract: false },
      ].sort((a, b) => a.name.localeCompare(b.name)),
    );
  });

  it("is for buyers only", async () => {
    expect(
      await failure(as(alfaOwner, (tx) => listRfqSuppliers(tx, alfaOwner))),
    ).toBeInstanceOf(NotFound);
  });
});

describe("createRfq", () => {
  it("stores the RFQ with its number, the copies and the invitations (a buyer MEMBER may send one)", async () => {
    rfq1 = await send(hotelMember);
    expect(rfq1.number).toMatch(/^RFQ-\d{4}-\d{6}$/);
    expect(rfq1).toMatchObject({
      title: "Inox kolica za posluživanje",
      quantity: 10,
      unit: "piece",
      status: "open",
      acceptingQuotes: true,
      buyerName: "Hotel Čaplja d.o.o.",
      deliveryCity: "Budva",
      deliveryLocationId: loc.hotel,
      quoteCount: 0,
      quotes: [],
      order: null,
    });
    expect(rfq1.invitedSuppliers.map((s) => [s.orgId, s.quoted])).toEqual(
      [
        [alfa, false],
        [beta, false],
      ].sort(),
    );
    expect(await get(hotelOwner, rfq1.id)).toEqual(rfq1);
  });

  it("refuses a last day in the past or too far ahead", async () => {
    expect(
      await validationFields(send(hotelOwner, { quotesDueOn: inDays(-1) })),
    ).toEqual(["quotesDueOn"]);
    expect(
      await validationFields(send(hotelOwner, { quotesDueOn: inDays(61) })),
    ).toEqual(["quotesDueOn"]);
  });

  it("refuses an archived location (409) and another buyer's location (404)", async () => {
    expect(
      await conflictReason(
        send(hotelOwner, { deliveryLocationId: loc.hotelOld }),
      ),
    ).toBe("DELIVERY_LOCATION_ARCHIVED");
    expect(
      await failure(send(hotelOwner, { deliveryLocationId: loc.cafe })),
    ).toBeInstanceOf(NotFound);
  });

  it("refuses a pending or suspended supplier (422) and the buyer's own company (409)", async () => {
    for (const bad of [pendo, sigma]) {
      expect(
        await validationFields(
          send(hotelOwner, { supplierOrgIds: [alfa, bad] }),
        ),
      ).toEqual(["supplierOrgIds"]);
    }
    expect(
      await conflictReason(send(hotelOwner, { supplierOrgIds: [self] })),
    ).toBe("SAME_COMPANY");
  });

  it("is for buyers only", async () => {
    expect(await failure(send(alfaOwner))).toBeInstanceOf(NotFound);
    expect(await failure(send(platform))).toBeInstanceOf(NotFound);
  });
});

describe("who sees an RFQ", () => {
  beforeAll(async () => {
    rfq2 = await send(hotelOwner, {
      title: "Peškiri",
      supplierOrgIds: [alfa],
    });
    // Sigma was approved when it was invited, and suspended since.
    await owner.insert(rfqInvitations).values({
      rfqId: rfq2.id,
      supplierOrgId: sigma,
      buyerOrgId: hotel,
      supplierName: `Firma ${sigma}`,
    });
  });

  it("an invited supplier sees it without the other suppliers or the buyer's location", async () => {
    const seen = await get(alfaMember, rfq1.id);
    expect(seen).toMatchObject({
      id: rfq1.id,
      buyerName: "Hotel Čaplja d.o.o.",
      deliveryCity: "Budva",
      deliveryLocationId: null,
      invitedSuppliers: [],
      quotes: [],
    });
    const inbox = await as(alfaMember, (tx) => listRfqs(tx, alfaMember));
    expect(inbox.items.map((r) => r.id).sort()).toEqual(
      [rfq1.id, rfq2.id].sort(),
    );
  });

  it("a supplier that is not invited, and another buyer, get NotFound and an empty list", async () => {
    expect(await failure(get(betaOwner, rfq2.id))).toBeInstanceOf(NotFound);
    expect(await failure(get(cafeOwner, rfq1.id))).toBeInstanceOf(NotFound);
    expect((await as(cafeOwner, (tx) => listRfqs(tx, cafeOwner))).total).toBe(
      0,
    );
  });

  it("the platform reads it all", async () => {
    expect((await get(platform, rfq1.id)).invitedSuppliers).toHaveLength(2);
  });
});

describe("submitRfqQuote", () => {
  it("stores the quote; amounts for the whole quantity; the supplier sees only its own", async () => {
    const seen = await quote(alfaMember, rfq1.id, { note: "Isporuka u Budvu" });
    expect(seen.quotes).toHaveLength(1);
    expect(seen.quotes[0]).toMatchObject({
      supplierOrgId: alfa,
      supplierName: `Firma ${alfa}`,
      unitPriceCents: 15_900,
      quantity: 10,
      netCents: 159_000,
      vatCents: 33_390,
      grossCents: 192_390,
      note: "Isporuka u Budvu",
      state: "submitted",
      acceptModes: [],
    });
    await quote(betaOwner, rfq1.id, { unitPriceCents: 14_900 });
    expect(
      (await get(betaOwner, rfq1.id)).quotes.map((q) => q.supplierOrgId),
    ).toEqual([beta]);
  });

  it("the buyer sees every quote; direct only under an active contract", async () => {
    const seen = await get(hotelOwner, rfq1.id);
    expect(seen.quoteCount).toBe(2);
    expect(
      Object.fromEntries(
        seen.quotes.map((q) => [q.supplierOrgId, q.acceptModes]),
      ),
    ).toEqual({ [alfa]: ["direct", "platform"], [beta]: ["platform"] });
    expect(seen.invitedSuppliers.every((s) => s.quoted)).toBe(true);
    const list = await as(hotelOwner, (tx) => listRfqs(tx, hotelOwner));
    expect(list.items.find((r) => r.id === rfq1.id)?.quoteCount).toBe(2);
    const inbox = await as(alfaOwner, (tx) => listRfqs(tx, alfaOwner));
    expect(inbox.items.find((r) => r.id === rfq1.id)?.quoteCount).toBe(1);
  });

  it("refuses a second quote, a VAT rate the platform does not use and a validity out of range", async () => {
    expect(await conflictReason(quote(alfaOwner, rfq1.id))).toBe(
      "RFQ_QUOTE_ALREADY_SUBMITTED",
    );
    expect(
      await validationFields(
        quote(alfaOwner, rfq2.id, { vatRateBps: 1800, validUntil: inDays(-1) }),
      ),
    ).toEqual(["vatRateBps", "validUntil"]);
    expect(
      await validationFields(
        quote(alfaOwner, rfq2.id, { validUntil: inDays(91) }),
      ),
    ).toEqual(["validUntil"]);
  });

  it("refuses a supplier that is not invited (404), a suspended one, a buyer", async () => {
    expect(await failure(quote(betaOwner, rfq2.id))).toBeInstanceOf(NotFound);
    expect(await conflictReason(quote(sigmaOwner, rfq2.id))).toBe(
      "SUPPLIER_SUSPENDED",
    );
    expect(await failure(quote(hotelOwner, rfq2.id))).toBeInstanceOf(NotFound);
  });

  it("refuses a quote after the RFQ's last day", async () => {
    await owner
      .update(rfqRequests)
      .set({ quotesDueOn: inDays(-1) })
      .where(inArray(rfqRequests.id, [rfq2.id]));
    expect(await conflictReason(quote(alfaOwner, rfq2.id))).toBe(
      "RFQ_QUOTES_DUE_PASSED",
    );
    expect((await get(hotelOwner, rfq2.id)).acceptingQuotes).toBe(false);
  });

  it("shows a submitted quote past its validity as expired, which cannot be accepted", async () => {
    await owner.insert(rfqQuotes).values({
      rfqId: rfq2.id,
      supplierOrgId: alfa,
      buyerOrgId: hotel,
      unitPriceCents: 500,
      vatRateBps: 2100,
      leadTimeDays: 1,
      validUntil: inDays(-1),
    });
    const [expired] = (await get(hotelOwner, rfq2.id)).quotes;
    expect(expired).toMatchObject({ state: "expired", acceptModes: [] });
  });
});

describe("closeRfq", () => {
  it("only the buyer closes its RFQ: a supplier or another buyer gets NotFound", async () => {
    for (const a of [alfaOwner, cafeOwner]) {
      expect(
        await failure(as(a, (tx) => closeRfq(tx, a, { rfqId: rfq1.id }))),
      ).toBeInstanceOf(NotFound);
    }
  });

  it("closes it and rejects the waiting quotes; then no quote, no second close", async () => {
    const closed = await as(hotelMember, (tx) =>
      closeRfq(tx, hotelMember, { rfqId: rfq1.id }),
    );
    expect(closed).toMatchObject({ status: "closed", acceptingQuotes: false });
    expect(closed.quotes.map((q) => [q.state, q.acceptModes])).toEqual([
      ["rejected", []],
      ["rejected", []],
    ]);
    expect(
      await conflictReason(
        as(hotelOwner, (tx) => closeRfq(tx, hotelOwner, { rfqId: rfq1.id })),
      ),
    ).toBe("RFQ_CLOSED");
    const [stored] = await owner
      .select({ closedAt: rfqRequests.closedAt })
      .from(rfqRequests)
      .where(inArray(rfqRequests.id, [rfq1.id]));
    expect(stored?.closedAt).not.toBeNull();
  });

  it("filters the list by status", async () => {
    const closed = await as(hotelOwner, (tx) =>
      listRfqs(tx, hotelOwner, { status: "closed" }),
    );
    expect(closed.items.map((r) => r.id)).toEqual([rfq1.id]);
    const open = await as(hotelOwner, (tx) =>
      listRfqs(tx, hotelOwner, { status: "open" }),
    );
    expect(open.items.map((r) => r.id)).toEqual([rfq2.id]);
  });

  it("a closed RFQ takes no quote", async () => {
    const rfq3 = await send(hotelOwner, { supplierOrgIds: [beta] });
    await as(hotelOwner, (tx) => closeRfq(tx, hotelOwner, { rfqId: rfq3.id }));
    expect(await conflictReason(quote(betaOwner, rfq3.id))).toBe("RFQ_CLOSED");
  });
});

describe("acceptRfqQuote", () => {
  /** A gateway that answers every new payment with a card page (the card payment after the commit). */
  const paymentsAsked: CreatePaymentRequest[] = [];
  const gateway: PaymentProvider = {
    async createPayment(request) {
      paymentsAsked.push(request);
      return {
        id: `gw_${request.reference.slice(0, 8)}`,
        status: "requires_card",
        amountCents: request.amountCents,
        currency: "EUR",
        reference: request.reference,
        hostedUrl: `https://gateway.test/pay/${request.reference}`,
        failureCode: null,
        refundedCents: 0,
        refunds: [],
      };
    },
    async getPayment() {
      return null;
    },
    async refundPayment() {
      throw new Error("not used here");
    },
  };
  const accept = (a: Actor, quoteId: string, mode: "direct" | "platform") =>
    acceptRfqQuote(a, { quoteId, mode }, { provider: gateway });
  const quoteOf = (detail: RfqDetail, supplier: string) =>
    detail.quotes.find((q) => q.supplierOrgId === supplier)!;
  const storedQuotes = (rfqId: string) =>
    owner
      .select({ supplier: rfqQuotes.supplierOrgId, status: rfqQuotes.status })
      .from(rfqQuotes)
      .where(eq(rfqQuotes.rfqId, rfqId));
  const storedRfq = async (rfqId: string) =>
    (
      await owner
        .select({ status: rfqRequests.status })
        .from(rfqRequests)
        .where(eq(rfqRequests.id, rfqId))
    )[0]!.status;

  let rfqA: RfqDetail; // Alfa + Beta quote; Beta's is accepted (platform)

  beforeAll(async () => {
    const sent = await send(hotelOwner, { title: "Kolica za room service" });
    await quote(alfaOwner, sent.id);
    await quote(betaOwner, sent.id, { unitPriceCents: 14_900 });
    rfqA = await get(hotelOwner, sent.id);
  });

  it("a supplier, another buyer and the platform cannot accept (NotFound); a bad mode is 422", async () => {
    const betaQuote = quoteOf(rfqA, beta).id;
    for (const a of [betaOwner, cafeOwner, platform]) {
      expect(await failure(accept(a, betaQuote, "platform"))).toBeInstanceOf(
        NotFound,
      );
    }
    expect(
      await validationFields(
        acceptRfqQuote(hotelOwner, {
          quoteId: betaQuote,
          mode: "cash" as "platform",
        }),
      ),
    ).toEqual(["mode"]);
  });

  it("refuses direct without an active contract and changes nothing", async () => {
    expect(
      await conflictReason(
        accept(hotelOwner, quoteOf(rfqA, beta).id, "direct"),
      ),
    ).toBe("AGREEMENT_STATE_INVALID");
    expect(await storedRfq(rfqA.id)).toBe("open");
    expect((await storedQuotes(rfqA.id)).map((q) => q.status)).toEqual([
      "submitted",
      "submitted",
    ]);
  });

  it("places a platform order with the quote's price: one line, commission, ledger, pro-forma, card payment", async () => {
    const betaQuote = quoteOf(rfqA, beta);
    const order = await accept(hotelMember, betaQuote.id, "platform");
    // 10 × 149.00 € net, 21 % VAT.
    expect(order).toMatchObject({
      netCents: 149_000,
      vatCents: 31_290,
      grossCents: 180_290,
      platformGrossCents: 180_290,
      directGrossCents: 0,
    });
    expect(order.subOrders).toEqual([
      expect.objectContaining({
        supplierOrgId: beta,
        supplierName: `Firma ${beta}`,
        mode: "platform",
        grossCents: 180_290,
      }),
    ]);
    expect(order.paymentRedirectUrl).toMatch(/^https:\/\/gateway\.test\/pay\//);
    expect(paymentsAsked.at(-1)?.amountCents).toBe(180_290);

    const [stored] = await owner
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, order.id));
    expect(stored).toMatchObject({
      source: "rfq",
      rfqQuoteId: betaQuote.id,
      idempotencyKey: rfqOrderKey(betaQuote.id),
      placedByUserId: hotelMember.userId,
    });
    const subId = order.subOrders[0]!.id;
    const lines = await owner
      .select()
      .from(schema.orderLines)
      .where(eq(schema.orderLines.subOrderId, subId));
    expect(lines).toEqual([
      expect.objectContaining({
        productId: null,
        priceSource: "rfq",
        sku: rfqA.number,
        name: "Kolica za room service",
        unit: "piece",
        quantity: 10,
        unitPriceCents: 14_900,
        vatRateBps: 2100,
        lineNetCents: 149_000,
        lineVatCents: 31_290,
        lineGrossCents: 180_290,
      }),
    ]);
    const [sub] = await owner
      .select()
      .from(schema.subOrders)
      .where(eq(schema.subOrders.id, subId));
    expect(sub).toMatchObject({ commissionBps: 650 });
    const commission = commissionCents(149_000, 650);
    expect(sub!.commissionCents).toBe(commission);
    const ledger = await owner
      .select({
        type: schema.ledgerEntries.type,
        amountCents: schema.ledgerEntries.amountCents,
      })
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.subOrderId, subId));
    expect(ledger).toEqual(
      expect.arrayContaining([
        { type: "sale", amountCents: 180_290 },
        { type: "commission", amountCents: -commission },
      ]),
    );
    expect(ledger).toHaveLength(2);
    const proformas = await owner
      .select({ grossCents: schema.proformaInvoices.grossCents })
      .from(schema.proformaInvoices)
      .where(eq(schema.proformaInvoices.orderId, order.id));
    expect(proformas).toEqual([{ grossCents: 180_290 }]);

    // The RFQ is closed, Beta's quote accepted, Alfa's rejected — and the buyer's detail links the order.
    const after = await get(hotelOwner, rfqA.id);
    expect(after).toMatchObject({
      status: "closed",
      order: { id: order.id, number: order.number },
    });
    expect(quoteOf(after, beta).state).toBe("accepted");
    expect(quoteOf(after, alfa).state).toBe("rejected");
    expect(after.quotes.every((q) => q.acceptModes.length === 0)).toBe(true);
  });

  it("accepting again, or the rejected quote, is 409 RFQ_QUOTE_NOT_OPEN — still one order", async () => {
    for (const supplier of [beta, alfa]) {
      expect(
        await conflictReason(
          accept(hotelOwner, quoteOf(rfqA, supplier).id, "platform"),
        ),
      ).toBe("RFQ_QUOTE_NOT_OPEN");
    }
    const placed = await owner
      .select({ id: schema.orders.id })
      .from(schema.orders)
      .where(
        inArray(
          schema.orders.rfqQuoteId,
          rfqA.quotes.map((q) => q.id),
        ),
      );
    expect(placed).toHaveLength(1);
  });

  it("refuses an expired quote (409) and leaves it submitted", async () => {
    const expired = (await get(hotelOwner, rfq2.id)).quotes[0]!;
    expect(expired.state).toBe("expired");
    expect(await conflictReason(accept(hotelOwner, expired.id, "direct"))).toBe(
      "RFQ_QUOTE_EXPIRED",
    );
    expect((await storedQuotes(rfq2.id)).map((q) => q.status)).toEqual([
      "submitted",
    ]);
  });

  it("direct under the active contract: no pro-forma, no card payment; submitted without the supplier API", async () => {
    const sent = await send(hotelOwner, { supplierOrgIds: [alfa] });
    await quote(alfaOwner, sent.id);
    const alfaQuote = quoteOf(await get(hotelOwner, sent.id), alfa);
    expect(alfaQuote.acceptModes).toEqual(["direct", "platform"]);
    const asked = paymentsAsked.length;

    const order = await accept(hotelOwner, alfaQuote.id, "direct");
    expect(order).toMatchObject({
      grossCents: 192_390,
      platformGrossCents: 0,
      directGrossCents: 192_390,
      paymentRedirectUrl: null,
    });
    expect(paymentsAsked).toHaveLength(asked);
    expect(
      await owner
        .select({ id: schema.proformaInvoices.id })
        .from(schema.proformaInvoices)
        .where(eq(schema.proformaInvoices.orderId, order.id)),
    ).toEqual([]);
    const subId = order.subOrders[0]!.id;
    const ledger = await owner
      .select({ type: schema.ledgerEntries.type })
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.subOrderId, subId));
    expect(ledger.map((e) => e.type)).toEqual(["commission"]);

    // No supplier API runs in this test: had the job called it, it would have thrown.
    await processSupplierSubmit({ subOrderId: subId });
    const [sub] = await owner
      .select({ submission: schema.subOrders.supplierSubmission })
      .from(schema.subOrders)
      .where(eq(schema.subOrders.id, subId));
    expect(sub?.submission).toBe("accepted");
  });

  it("two quotes of one RFQ accepted at the same time: one order, the other 409", async () => {
    const sent = await send(hotelOwner, { title: "Stolnjaci" });
    await quote(alfaOwner, sent.id);
    await quote(betaOwner, sent.id);
    const detail = await get(hotelOwner, sent.id);
    const results = await Promise.allSettled([
      accept(hotelOwner, quoteOf(detail, alfa).id, "platform"),
      accept(hotelMember, quoteOf(detail, beta).id, "platform"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [lost] = results.filter((r) => r.status === "rejected");
    expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(Conflict);
    expect((await storedQuotes(sent.id)).map((q) => q.status).sort()).toEqual([
      "accepted",
      "rejected",
    ]);
  });

  it("an archived delivery location refuses the order and rolls the acceptance back", async () => {
    const [spare] = await owner
      .insert(buyerLocations)
      .values({
        organizationId: hotel,
        label: "spare",
        addressLine: "Obala 2",
        city: "Tivat",
        postalCode: "85320",
        isDefault: false,
      })
      .returning({ id: buyerLocations.id });
    const sent = await send(hotelOwner, {
      deliveryLocationId: spare!.id,
      supplierOrgIds: [beta],
    });
    await quote(betaOwner, sent.id);
    await owner
      .update(buyerLocations)
      .set({ archivedAt: new Date() })
      .where(eq(buyerLocations.id, spare!.id));

    const betaQuote = quoteOf(await get(hotelOwner, sent.id), beta);
    expect(
      await conflictReason(accept(hotelOwner, betaQuote.id, "platform")),
    ).toBe("DELIVERY_LOCATION_ARCHIVED");
    expect(await storedRfq(sent.id)).toBe("open");
    expect((await storedQuotes(sent.id)).map((q) => q.status)).toEqual([
      "submitted",
    ]);
  });
});
