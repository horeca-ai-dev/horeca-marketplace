/**
 * Stretch S5 RFQ services (S5-B1 part 3, ADR 019) against a real, migrated Postgres with RLS on: what is stored, who
 * sees what (the buyer everything of its own, an invited supplier only its own quote, nobody else anything), the
 * refusals (policy, input, dates, location, suppliers, suspended, closed, last day passed, a second quote) and closing.
 *
 *   Buyers:    Hotel (active contract with Alfa; a location + an archived one) · Cafe (its own location)
 *   Suppliers: Alfa (owner, member) · Beta · Sigma (suspended) · Pendo (pending) · Self (the hotel's own company)
 * The tests run in order: later ones use the RFQs and quotes of earlier ones.
 */
import { randomBytes, randomInt } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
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
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(inArray(schema.user.id, userIds));
  await ownerPool.end();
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
