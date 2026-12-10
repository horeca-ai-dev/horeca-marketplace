/**
 * Stretch S1 price services (S1-B1, ADR 017) against a real, migrated Postgres with RLS on: what is stored, who reads
 * it (the editor, the product page), and the refusals (policy, input, own product, suspended supplier, archived
 * product, active contract, end date, overlapping periods).
 *
 *   Buyers:    A and C (active contracts with Alfa) · B (requested contract with Alfa)
 *   Suppliers: Alfa (owner, member) · Beta · Sigma (suspended)
 */
import { randomBytes, randomInt } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import {
  createBuyerPrice,
  deleteBuyerPrice,
  getProductPricing,
  setPriceTiers,
  todayInAppTimeZone,
} from "@/server/domain/prices";
import { getProductDetail } from "@/server/domain/product-detail";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { buyerPrices, categories, orgProfiles, products, supplierAgreements } =
  schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_prA_${run}`;
const buyerB = `t_prB_${run}`;
const buyerC = `t_prC_${run}`;
const alfa = `t_prAlfa_${run}`;
const beta = `t_prBeta_${run}`;
const sigma = `t_prSigma_${run}`;
const orgIds = [buyerA, buyerB, buyerC, alfa, beta, sigma];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aOwner = actor(buyerA, "buyer");
const bOwner = actor(buyerB, "buyer");
const cOwner = actor(buyerC, "buyer");
const alfaOwner = actor(alfa, "supplier");
const alfaMember = actor(alfa, "supplier", "member");
const betaOwner = actor(beta, "supplier");
const sigmaOwner = actor(sigma, "supplier");
const platform = actor(`t_prP_${run}`, "platform");
const userIds = [aOwner, bOwner, cOwner, alfaOwner].map((a) => a.userId);

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const p: Record<string, string> = {};
let today = "";

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.user)
    .values(
      userIds.map((id) => ({ id, name: id, email: `${id}@example.test` })),
    );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  const suppliers = [alfa, beta, sigma];
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: suppliers.includes(id) ? ("supplier" as const) : ("buyer" as const),
      status: id === sigma ? ("suspended" as const) : ("approved" as const),
      legalName: id === buyerA ? "Hotel Čaplja d.o.o." : `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  const [category] = await owner
    .insert(categories)
    .values({ path: `tpr_${run}`, slug: `tpr-${run}`, name: "Kat", depth: 1 })
    .returning({ id: categories.id });
  const add = async (
    label: string,
    supplierOrgId: string,
    status: "active" | "draft" | "archived" = "active",
  ) => {
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId,
        categoryId: category!.id,
        sku: `PR-${run}-${label}`,
        name: `Proizvod ${label}`,
        basePriceCents: 1000,
        vatRateBps: 2100,
        status,
      })
      .returning({ id: products.id });
    p[label] = row!.id;
  };
  await add("tiers", alfa);
  await add("bp", alfa);
  await add("alfaArchived", alfa, "archived");
  await add("beta", beta);
  await add("sigma", sigma);

  const active = (buyerOrgId: string, requestedByUserId: string) => ({
    buyerOrgId,
    supplierOrgId: alfa,
    status: "active" as const,
    requestedByUserId,
    decidedByUserId: alfaOwner.userId,
    decidedAt: now,
  });
  await owner.insert(supplierAgreements).values([
    active(buyerA, aOwner.userId),
    active(buyerC, cOwner.userId),
    {
      buyerOrgId: buyerB,
      supplierOrgId: alfa,
      status: "requested",
      requestedByUserId: bOwner.userId,
    },
  ]);
  today = await as(alfaOwner, (tx) => todayInAppTimeZone(tx));
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
  for (const table of ["buyer_prices", "price_tiers"]) {
    await owner.execute(
      sql`delete from ${sql.identifier(table)} where supplier_org_id in (${ids})`,
    );
  }
  await owner.execute(
    sql`delete from supplier_agreements where buyer_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from products where supplier_org_id in (${ids})`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tpr_${run}`}::ltree`,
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

const tiersOnPage = (a: Actor) =>
  as(a, (tx) => getProductDetail(tx, a, p.tiers!)).then((d) => d.priceTiers);

describe("setPriceTiers", () => {
  it("stores the list sorted; the editor and every buyer's product page show it", async () => {
    expect(
      await as(alfaMember, (tx) =>
        setPriceTiers(tx, alfaMember, {
          productId: p.tiers!,
          tiers: [
            { minQuantity: 50, unitPriceCents: 800 },
            { minQuantity: 10, unitPriceCents: 900 },
          ],
        }),
      ),
    ).toEqual([
      { minQuantity: 10, unitPriceCents: 900 },
      { minQuantity: 50, unitPriceCents: 800 },
    ]);
    const expected = [
      { minQuantity: 10, unitPriceCents: 900 },
      { minQuantity: 50, unitPriceCents: 800 },
    ];
    for (const a of [alfaOwner, alfaMember, platform]) {
      const view = await as(a, (tx) => getProductPricing(tx, a, p.tiers!));
      expect(view).toEqual({
        productId: p.tiers,
        basePriceCents: 1000,
        tiers: expected,
        buyerPrices: [],
      });
    }
    // Tiers are public to whoever sees the product — a buyer without any contract too.
    for (const a of [aOwner, bOwner, betaOwner]) {
      expect(await tiersOnPage(a)).toEqual(expected);
    }
  });

  it("saving again replaces the whole list; an empty list removes every tier", async () => {
    await as(alfaOwner, (tx) =>
      setPriceTiers(tx, alfaOwner, {
        productId: p.tiers!,
        tiers: [{ minQuantity: 20, unitPriceCents: 850 }],
      }),
    );
    expect(await tiersOnPage(aOwner)).toEqual([
      { minQuantity: 20, unitPriceCents: 850 },
    ]);
    await as(alfaOwner, (tx) =>
      setPriceTiers(tx, alfaOwner, { productId: p.tiers!, tiers: [] }),
    );
    expect(await tiersOnPage(aOwner)).toEqual([]);
  });

  it("another supplier's product → NotFound; an archived product → 409; a suspended supplier → 409 SUPPLIER_SUSPENDED", async () => {
    expect(
      await failure(
        as(alfaOwner, (tx) =>
          setPriceTiers(tx, alfaOwner, { productId: p.beta!, tiers: [] }),
        ),
      ),
    ).toBeInstanceOf(NotFound);
    const archived = await failure(
      as(alfaOwner, (tx) =>
        setPriceTiers(tx, alfaOwner, { productId: p.alfaArchived!, tiers: [] }),
      ),
    );
    expect(archived).toBeInstanceOf(Conflict);
    expect((archived as Conflict).reason).toBeUndefined();
    const suspended = await failure(
      as(sigmaOwner, (tx) =>
        setPriceTiers(tx, sigmaOwner, { productId: p.sigma!, tiers: [] }),
      ),
    );
    expect((suspended as Conflict).reason).toBe("SUPPLIER_SUSPENDED");
  });

  it("two tiers at the same quantity → Validation on `tiers`, and the stored list stays as it was", async () => {
    await as(alfaOwner, (tx) =>
      setPriceTiers(tx, alfaOwner, {
        productId: p.tiers!,
        tiers: [{ minQuantity: 5, unitPriceCents: 950 }],
      }),
    );
    const error = await failure(
      as(alfaOwner, (tx) =>
        setPriceTiers(tx, alfaOwner, {
          productId: p.tiers!,
          tiers: [
            { minQuantity: 10, unitPriceCents: 900 },
            { minQuantity: 10, unitPriceCents: 800 },
          ],
        }),
      ),
    );
    expect(error).toBeInstanceOf(Validation);
    expect(Object.keys((error as Validation).fieldErrors)).toEqual(["tiers"]);
    expect(await tiersOnPage(aOwner)).toEqual([
      { minQuantity: 5, unitPriceCents: 950 },
    ]);
  });
});

describe("createBuyerPrice and getProductPricing", () => {
  const input = (over: Record<string, unknown> = {}) => ({
    productId: p.bp!,
    buyerOrgId: buyerA,
    unitPriceCents: 850,
    validFrom: "2020-01-01",
    validTo: today,
    ...over,
  });
  const created: Record<string, string> = {};

  it("stores a period for a buyer with an active contract and answers it with the buyer's name and state", async () => {
    const current = await as(alfaMember, (tx) =>
      createBuyerPrice(tx, alfaMember, input()),
    );
    // The end date may be today (both days count).
    expect(current).toEqual({
      id: expect.any(String),
      productId: p.bp,
      buyerOrgId: buyerA,
      buyerName: "Hotel Čaplja d.o.o.",
      unitPriceCents: 850,
      validFrom: "2020-01-01",
      validTo: today,
      state: "current",
    });
    created.current = current.id;
    const upcoming = await as(alfaOwner, (tx) =>
      createBuyerPrice(
        tx,
        alfaOwner,
        input({
          unitPriceCents: 800,
          validFrom: "2999-01-01",
          validTo: null,
        }),
      ),
    );
    expect(upcoming.state).toBe("upcoming");
    created.upcoming = upcoming.id;
    // Another buyer's period of the same product does not collide with A's.
    const forC = await as(alfaOwner, (tx) =>
      createBuyerPrice(
        tx,
        alfaOwner,
        input({ buyerOrgId: buyerC, unitPriceCents: 700 }),
      ),
    );
    created.forC = forC.id;
  });

  it("a period that overlaps one of the same buyer → 409 BUYER_PRICE_OVERLAP, nothing stored", async () => {
    for (const period of [
      { validFrom: today, validTo: today },
      { validFrom: "2998-01-01", validTo: "2999-01-01" },
      { validFrom: "2021-06-01", validTo: null },
    ]) {
      const error = await failure(
        as(alfaOwner, (tx) => createBuyerPrice(tx, alfaOwner, input(period))),
      );
      expect(error).toBeInstanceOf(Conflict);
      expect((error as Conflict).reason).toBe("BUYER_PRICE_OVERLAP");
    }
  });

  it("the editor (supplier and platform) lists every period of the product with its state", async () => {
    // An ended period of C, written past the services (they refuse an end date in the past).
    await owner.insert(buyerPrices).values({
      productId: p.bp!,
      supplierOrgId: alfa,
      buyerOrgId: buyerC,
      unitPriceCents: 650,
      validFrom: "2019-01-01",
      validTo: "2019-12-31",
    });
    for (const a of [alfaOwner, platform]) {
      const view = await as(a, (tx) => getProductPricing(tx, a, p.bp!));
      expect(
        view.buyerPrices.map((b) => [b.buyerName, b.unitPriceCents, b.state]),
      ).toEqual([
        [`Firma ${buyerC}`, 650, "ended"],
        [`Firma ${buyerC}`, 700, "current"],
        ["Hotel Čaplja d.o.o.", 850, "current"],
        ["Hotel Čaplja d.o.o.", 800, "upcoming"],
      ]);
      // Only this product's periods: the other product of the same supplier has none.
      const other = await as(a, (tx) => getProductPricing(tx, a, p.tiers!));
      expect(other.buyerPrices).toEqual([]);
    }
  });

  it("„Vaša cijena“: each buyer sees only its own price valid today; no buyer sees another's, no supplier sees one", async () => {
    const yourPrice = (a: Actor) =>
      as(a, (tx) => getProductDetail(tx, a, p.bp!)).then((d) => d.yourPrice);
    expect(await yourPrice(aOwner)).toEqual({
      unitPriceCents: 850,
      validTo: today,
    });
    expect(await yourPrice(cOwner)).toEqual({
      unitPriceCents: 700,
      validTo: today,
    });
    for (const a of [bOwner, betaOwner, alfaOwner, platform]) {
      expect(await yourPrice(a)).toBeNull();
    }
  });

  it("a buyer, another supplier, a malformed id → NotFound for the editor", async () => {
    for (const a of [aOwner, betaOwner]) {
      expect(
        await failure(as(a, (tx) => getProductPricing(tx, a, p.bp!))),
      ).toBeInstanceOf(NotFound);
    }
    expect(
      await failure(
        as(alfaOwner, (tx) => getProductPricing(tx, alfaOwner, "x")),
      ),
    ).toBeInstanceOf(NotFound);
  });

  it("only a requested contract, or an organization unknown to the supplier → the same 409 BUYER_PRICE_AGREEMENT_REQUIRED", async () => {
    for (const buyerOrgId of [buyerB, `t_prNobody_${run}`]) {
      const error = await failure(
        as(alfaOwner, (tx) =>
          createBuyerPrice(tx, alfaOwner, input({ buyerOrgId })),
        ),
      );
      expect((error as Conflict).reason).toBe("BUYER_PRICE_AGREEMENT_REQUIRED");
    }
  });

  it("an end date that has passed → Validation on `validTo`", async () => {
    const error = await failure(
      as(alfaOwner, (tx) =>
        createBuyerPrice(
          tx,
          alfaOwner,
          input({ validFrom: "2018-01-01", validTo: "2018-12-31" }),
        ),
      ),
    );
    expect(error).toBeInstanceOf(Validation);
    expect(Object.keys((error as Validation).fieldErrors)).toEqual(["validTo"]);
  });

  it("another supplier's product → NotFound; an archived one → 409; a suspended supplier → 409 SUPPLIER_SUSPENDED", async () => {
    expect(
      await failure(
        as(betaOwner, (tx) => createBuyerPrice(tx, betaOwner, input())),
      ),
    ).toBeInstanceOf(NotFound);
    expect(
      await failure(
        as(alfaOwner, (tx) =>
          createBuyerPrice(tx, alfaOwner, input({ productId: p.alfaArchived })),
        ),
      ),
    ).toBeInstanceOf(Conflict);
    const suspended = await failure(
      as(sigmaOwner, (tx) =>
        createBuyerPrice(tx, sigmaOwner, input({ productId: p.sigma })),
      ),
    );
    expect((suspended as Conflict).reason).toBe("SUPPLIER_SUSPENDED");
  });

  it("deleteBuyerPrice: another supplier or an unknown id → NotFound; the own one goes, and the buyer's price with it", async () => {
    const remove = (a: Actor, buyerPriceId: string) =>
      as(a, (tx) => deleteBuyerPrice(tx, a, { buyerPriceId }));
    expect(await failure(remove(betaOwner, created.current!))).toBeInstanceOf(
      NotFound,
    );
    expect(
      await failure(remove(alfaOwner, "11111111-1111-4111-8111-111111111111")),
    ).toBeInstanceOf(NotFound);
    const suspended = await failure(remove(sigmaOwner, created.current!));
    expect((suspended as Conflict).reason).toBe("SUPPLIER_SUSPENDED");

    await remove(alfaMember, created.current!);
    const left = await as(alfaOwner, (tx) =>
      getProductPricing(tx, alfaOwner, p.bp!),
    );
    expect(left.buyerPrices.map((b) => b.id)).not.toContain(created.current);
    expect(left.buyerPrices).toHaveLength(3);
    expect(
      (await as(aOwner, (tx) => getProductDetail(tx, aOwner, p.bp!))).yourPrice,
    ).toBeNull();
    // Deleted twice → NotFound.
    expect(await failure(remove(alfaOwner, created.current!))).toBeInstanceOf(
      NotFound,
    );
  });
});
