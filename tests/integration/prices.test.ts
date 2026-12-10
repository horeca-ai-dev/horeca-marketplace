/**
 * Stretch S1 price services (S1-B1, ADR 017) against a real, migrated Postgres with RLS on — PART 1: the stubs. Their
 * checks are the real ones (policy, input, own product, suspended supplier, archived product, active contract, end
 * date); nothing is stored until migration 0014 (part 2) and the real services (part 3) replace these expectations.
 *
 *   Buyers:    A (active contract with Alfa) · B (requested contract with Alfa)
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
const { categories, orgProfiles, products, supplierAgreements } = schema;

const run = randomBytes(4).toString("hex");
const buyerA = `t_prA_${run}`;
const buyerB = `t_prB_${run}`;
const alfa = `t_prAlfa_${run}`;
const beta = `t_prBeta_${run}`;
const sigma = `t_prSigma_${run}`;
const orgIds = [buyerA, buyerB, alfa, beta, sigma];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const aOwner = actor(buyerA, "buyer");
const bOwner = actor(buyerB, "buyer");
const alfaOwner = actor(alfa, "supplier");
const alfaMember = actor(alfa, "supplier", "member");
const betaOwner = actor(beta, "supplier");
const sigmaOwner = actor(sigma, "supplier");
const platform = actor(`t_prP_${run}`, "platform");
const userIds = [aOwner, bOwner, alfaOwner].map((a) => a.userId);

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const p: Record<string, string> = {};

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
  await add("alfa", alfa);
  await add("alfaArchived", alfa, "archived");
  await add("beta", beta);
  await add("sigma", sigma);

  await owner.insert(supplierAgreements).values([
    {
      buyerOrgId: buyerA,
      supplierOrgId: alfa,
      status: "active",
      requestedByUserId: aOwner.userId,
      decidedByUserId: alfaOwner.userId,
      decidedAt: now,
    },
    {
      buyerOrgId: buyerB,
      supplierOrgId: alfa,
      status: "requested",
      requestedByUserId: bOwner.userId,
    },
  ]);
});

afterAll(async () => {
  const ids = sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  );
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

describe("getProductPricing (stub: base price, no tiers, no buyer prices)", () => {
  it("the supplier (owner and member) and the platform read the editor of the product", async () => {
    const expected = {
      productId: p.alfa,
      basePriceCents: 1000,
      tiers: [],
      buyerPrices: [],
    };
    for (const a of [alfaOwner, alfaMember, platform]) {
      expect(await as(a, (tx) => getProductPricing(tx, a, p.alfa!))).toEqual(
        expected,
      );
    }
  });

  it("a buyer (even one with a contract), another supplier, a malformed id → NotFound", async () => {
    for (const a of [aOwner, betaOwner]) {
      expect(
        await failure(as(a, (tx) => getProductPricing(tx, a, p.alfa!))),
      ).toBeInstanceOf(NotFound);
    }
    expect(
      await failure(
        as(alfaOwner, (tx) => getProductPricing(tx, alfaOwner, "x")),
      ),
    ).toBeInstanceOf(NotFound);
  });
});

describe("setPriceTiers (stub: answers the tiers sorted, stores nothing)", () => {
  it("answers the list sorted by quantity; an empty list is allowed", async () => {
    expect(
      await as(alfaMember, (tx) =>
        setPriceTiers(tx, alfaMember, {
          productId: p.alfa!,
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
    expect(
      await as(alfaOwner, (tx) =>
        setPriceTiers(tx, alfaOwner, { productId: p.alfa!, tiers: [] }),
      ),
    ).toEqual([]);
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

  it("two tiers at the same quantity → Validation on `tiers`", async () => {
    const error = await failure(
      as(alfaOwner, (tx) =>
        setPriceTiers(tx, alfaOwner, {
          productId: p.alfa!,
          tiers: [
            { minQuantity: 10, unitPriceCents: 900 },
            { minQuantity: 10, unitPriceCents: 800 },
          ],
        }),
      ),
    );
    expect(error).toBeInstanceOf(Validation);
    expect(Object.keys((error as Validation).fieldErrors)).toEqual(["tiers"]);
  });
});

describe("createBuyerPrice (stub: answers the price it would store)", () => {
  const input = (over: Record<string, unknown> = {}) => ({
    productId: p.alfa!,
    buyerOrgId: buyerA,
    unitPriceCents: 850,
    validFrom: "2026-01-01",
    validTo: null,
    ...over,
  });

  it("a buyer with an active contract: the view with the buyer's name and today's state", async () => {
    const today = await as(alfaOwner, (tx) => todayInAppTimeZone(tx));
    const current = await as(alfaMember, (tx) =>
      createBuyerPrice(tx, alfaMember, input()),
    );
    expect(current).toEqual({
      id: expect.any(String),
      productId: p.alfa,
      buyerOrgId: buyerA,
      buyerName: "Hotel Čaplja d.o.o.",
      unitPriceCents: 850,
      validFrom: "2026-01-01",
      validTo: null,
      state: "current",
    });
    const upcoming = await as(alfaOwner, (tx) =>
      createBuyerPrice(
        tx,
        alfaOwner,
        input({ validFrom: "2999-01-01", validTo: "2999-12-31" }),
      ),
    );
    expect(upcoming.state).toBe("upcoming");
    // The end date may be today (both days count).
    const endsToday = await as(alfaOwner, (tx) =>
      createBuyerPrice(tx, alfaOwner, input({ validTo: today })),
    );
    expect(endsToday.state).toBe("current");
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
          input({ validFrom: "2020-01-01", validTo: "2020-12-31" }),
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
});

describe("deleteBuyerPrice (stub: no price exists yet)", () => {
  it("any id → NotFound", async () => {
    expect(
      await failure(
        as(alfaOwner, (tx) =>
          deleteBuyerPrice(tx, alfaOwner, {
            buyerPriceId: "11111111-1111-4111-8111-111111111111",
          }),
        ),
      ),
    ).toBeInstanceOf(NotFound);
  });
});

describe("the product page carries the S1 fields (stub: empty)", () => {
  it("no tiers and no „Vaša cijena“ for the buyer with a contract", async () => {
    const detail = await as(aOwner, (tx) =>
      getProductDetail(tx, aOwner, p.alfa!),
    );
    expect(detail.priceTiers).toEqual([]);
    expect(detail.yourPrice).toBeNull();
  });
});
