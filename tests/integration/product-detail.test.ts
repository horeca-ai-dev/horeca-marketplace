/**
 * getProductDetail (D7-B2b) against a real, migrated Postgres with RLS on: every call goes through withTx(actor), so
 * the policies of migrations 0005 / 0006 decide what is visible — the function adds no visibility rule of its own.
 *
 * Fixtures are committed as horeca_owner and removed in afterAll. The category tree has its own root and attributes
 * (suffix `run`), so no test depends on — or changes — the shared seed catalogue.
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { getProductDetail } from "@/server/domain/product-detail";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  products,
  productImages,
  productStock,
  categories,
  categoryAttributes,
  orgProfiles,
} = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_dA_${run}`;
const supplierB = `t_dB_${run}`;
const supplierS = `t_dS_${run}`; // suspended
const buyer = `t_dBuy_${run}`;
const platformOrg = `t_dPlat_${run}`;
const orgIds = [supplierA, supplierB, supplierS, buyer];

const actor = (orgId: string, orgType: Actor["orgType"]): Actor => ({
  userId: `u_${orgId}`,
  orgId,
  orgType,
  role: "owner",
});
const ownerA = actor(supplierA, "supplier");
const ownerB = actor(supplierB, "supplier");
const suspendedS = actor(supplierS, "supplier");
const buyerActor = actor(buyer, "buyer");
const platformActor = actor(platformOrg, "platform");

const detail = (a: Actor, productId: string) =>
  withTx(a, (tx: Tx) => getProductDetail(tx, a, productId));

const taxId = () => String(randomInt(10_000_000, 99_999_999));

let rootId: string;
let leafId: string;
let n = 0;

async function seedProduct(
  over: Partial<typeof products.$inferInsert> = {},
): Promise<typeof products.$inferSelect> {
  n += 1;
  const [row] = await owner
    .insert(products)
    .values({
      supplierOrgId: supplierA,
      categoryId: leafId,
      sku: `D-${run}-${n}`,
      name: "Fixture",
      basePriceCents: 1000,
      vatRateBps: 2100,
      status: "active",
      attributes: { capacity_l: 100 },
      ...over,
    })
    .returning();
  return row!;
}

async function seedImage(
  productId: string,
  position: number,
  status: "pending" | "ready" | "failed",
  over: Partial<typeof productImages.$inferInsert> = {},
) {
  const [row] = await owner
    .insert(productImages)
    .values({
      productId,
      supplierOrgId: supplierA,
      position,
      originalKey: `products/${randomUUID()}/original`,
      contentType: "image/jpeg",
      sizeBytes: 1000,
      status,
      ...over,
    })
    .returning();
  return row!;
}

/** The error a promise rejects with (fails the test if it resolves). */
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
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: `Firma ${id}`,
      taxId: taxId(),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );

  const path = `td_${run}`;
  const cat = async (parentId: string | null, label: string, depth: number) => {
    const [row] = await owner
      .insert(categories)
      .values({
        parentId,
        path: parentId ? `${path}.${label}` : path,
        slug: `${path}-${label}`,
        name: `Kategorija ${label}`,
        depth,
      })
      .returning({ id: categories.id });
    return row!.id;
  };
  rootId = await cat(null, "root", 1);
  leafId = await cat(rootId, "leaf", 2);

  const attr = (
    categoryId: string,
    a: Partial<typeof categoryAttributes.$inferInsert> & { key: string },
  ) => ({
    categoryId,
    label: `Oznaka ${a.key}`,
    type: "number" as const,
    position: 0,
    ...a,
  });
  await owner.insert(categoryAttributes).values([
    attr(rootId, { key: "weight_kg", unit: "kg" }),
    attr(leafId, { key: "capacity_l", unit: "l", position: 0 }),
    attr(leafId, {
      key: "finish",
      type: "enum",
      position: 1,
      options: [
        { value: "matte", label: "Mat" },
        { value: "gloss", label: "Sjaj" },
      ],
    }),
    attr(leafId, { key: "no_frost", type: "boolean", position: 2 }),
    attr(leafId, { key: "old_attr", position: 3, isActive: false }),
  ]);
});

afterAll(async () => {
  const mine = sql`select id from products where supplier_org_id in (${sql.join(
    orgIds.map((o) => sql`${o}`),
    sql`, `,
  )})`;
  await owner.execute(
    sql`delete from product_stock where product_id in (${mine})`,
  );
  await owner.execute(
    sql`delete from product_images where product_id in (${mine})`,
  );
  await owner.execute(
    sql`delete from products where supplier_org_id in (${sql.join(
      orgIds.map((o) => sql`${o}`),
      sql`, `,
    )})`,
  );
  await owner.execute(
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${`td_${run}`}::ltree)`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${`td_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`td_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await ownerPool.end();
  await closeDb();
});

describe("getProductDetail: what a buyer gets", () => {
  it("returns the product with its supplier, category path and attributes", async () => {
    const product = await seedProduct({
      sku: `FULL-${run}`,
      name: "Podpultni frižider",
      description: "Opis proizvoda",
      brand: "Marka",
      gtin: "12345678",
      mpn: "MPN-1",
      unit: "box",
      minOrderQty: 6,
      orderStep: 3,
      basePriceCents: 48900,
      vatRateBps: 2100,
      attributes: {
        capacity_l: 150,
        finish: "matte",
        no_frost: true,
        weight_kg: 42,
        old_attr: 7, // its definition is inactive: not shown
        not_a_definition: "x", // no definition at all: not shown
      },
    });

    const result = await detail(buyerActor, product.id);

    expect(result).toEqual({
      id: product.id,
      supplierOrgId: supplierA,
      supplierName: `Firma ${supplierA}`,
      categoryId: leafId,
      categoryName: "Kategorija leaf",
      sku: `FULL-${run}`,
      name: "Podpultni frižider",
      brand: "Marka",
      unit: "box",
      basePriceCents: 48900,
      vatRateBps: 2100,
      minOrderQty: 6,
      orderStep: 3,
      stock: "unknown",
      status: "active",
      description: "Opis proizvoda",
      gtin: "12345678",
      mpn: "MPN-1",
      categoryPath: [
        { id: rootId, name: "Kategorija root" },
        { id: leafId, name: "Kategorija leaf" },
      ],
      images: [],
      // The ancestors' definitions first, then the category's own in position order.
      attributes: [
        {
          key: "weight_kg",
          label: "Oznaka weight_kg",
          unit: "kg",
          value: 42,
          valueLabel: null,
        },
        {
          key: "capacity_l",
          label: "Oznaka capacity_l",
          unit: "l",
          value: 150,
          valueLabel: null,
        },
        {
          key: "finish",
          label: "Oznaka finish",
          unit: null,
          value: "matte",
          valueLabel: "Mat",
        },
        {
          key: "no_frost",
          label: "Oznaka no_frost",
          unit: null,
          value: true,
          valueLabel: null,
        },
      ],
      stockFetchedAt: null,
      priceTiers: [],
      yourPrice: null,
    });
  });

  it("an attribute without a value is left out, an enum value that is not an option has no label", async () => {
    const product = await seedProduct({
      attributes: { finish: "retired_option" },
    });
    const result = await detail(buyerActor, product.id);
    expect(result.attributes).toEqual([
      {
        key: "finish",
        label: "Oznaka finish",
        unit: null,
        value: "retired_option",
        valueLabel: null,
      },
    ]);
  });

  it("lists only the ready images, the lowest position first", async () => {
    const product = await seedProduct();
    const second = await seedImage(product.id, 1, "ready", {
      alt: "Druga",
      width: 640,
      height: 480,
    });
    const first = await seedImage(product.id, 0, "ready", { alt: "Glavna" });
    await seedImage(product.id, 2, "pending");
    await seedImage(product.id, 3, "failed");

    const result = await detail(buyerActor, product.id);

    expect(result.images).toEqual([
      { imageId: first.id, alt: "Glavna", width: null, height: null },
      { imageId: second.id, alt: "Druga", width: 640, height: 480 },
    ]);
  });
});

describe("getProductDetail: the stock badge", () => {
  const withStock = async (
    stock: Partial<typeof productStock.$inferInsert> | null,
  ) => {
    const product = await seedProduct();
    if (stock) {
      await owner.insert(productStock).values({
        productId: product.id,
        status: "ok",
        availableQty: 5,
        fetchedAt: new Date("2026-11-29T10:00:00Z"),
        ...stock,
      });
    }
    return detail(buyerActor, product.id);
  };

  it("answered with more than 5 → in_stock, with the time of the answer", async () => {
    const result = await withStock({ status: "ok", availableQty: 6 });
    expect(result.stock).toBe("in_stock");
    expect(result.stockFetchedAt).toBe("2026-11-29T10:00:00.000Z");
  });

  it("answered with 1 to 5 → low_stock, and the exact quantity is not in the answer", async () => {
    const result = await withStock({ status: "ok", availableQty: 5 });
    expect(result.stock).toBe("low_stock");
    expect(JSON.stringify(result)).not.toMatch(/availableQty|available_qty/);
  });

  it("answered with 0 → out_of_stock", async () => {
    expect((await withStock({ status: "ok", availableQty: 0 })).stock).toBe(
      "out_of_stock",
    );
  });

  it("the supplier's service did not answer → unknown, but the time is kept", async () => {
    const result = await withStock({ status: "unknown", availableQty: null });
    expect(result.stock).toBe("unknown");
    expect(result.stockFetchedAt).toBe("2026-11-29T10:00:00.000Z");
  });

  it("never asked → unknown, no time", async () => {
    const result = await withStock(null);
    expect(result.stock).toBe("unknown");
    expect(result.stockFetchedAt).toBeNull();
  });
});

describe("getProductDetail: visibility (RLS decides)", () => {
  it("a buyer cannot see a draft, an archived product or a suspended supplier's product — all NotFound", async () => {
    const draft = await seedProduct({ status: "draft" });
    const archived = await seedProduct({ status: "archived" });
    const ofSuspended = await seedProduct({ supplierOrgId: supplierS });
    for (const product of [draft, archived, ofSuspended]) {
      expect(await failure(detail(buyerActor, product.id))).toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("another supplier cannot see a competitor's draft, but sees its active product", async () => {
    const draft = await seedProduct({ status: "draft" });
    const active = await seedProduct();
    expect(await failure(detail(ownerB, draft.id))).toBeInstanceOf(NotFound);
    expect((await detail(ownerB, active.id)).id).toBe(active.id);
  });

  it("a supplier sees its own products in every status, even while suspended", async () => {
    const draft = await seedProduct({ status: "draft" });
    const archived = await seedProduct({ status: "archived" });
    expect((await detail(ownerA, draft.id)).status).toBe("draft");
    expect((await detail(ownerA, archived.id)).status).toBe("archived");

    const mine = await seedProduct({ supplierOrgId: supplierS });
    expect((await detail(suspendedS, mine.id)).supplierOrgId).toBe(supplierS);
  });

  it("the platform sees every status", async () => {
    const draft = await seedProduct({ status: "draft" });
    expect((await detail(platformActor, draft.id)).status).toBe("draft");
  });

  it("an unknown id and a malformed id are both NotFound", async () => {
    expect(await failure(detail(buyerActor, randomUUID()))).toBeInstanceOf(
      NotFound,
    );
    for (const bad of ["", "abc", "123", "' OR 1=1 --"]) {
      expect(await failure(detail(buyerActor, bad))).toBeInstanceOf(NotFound);
    }
  });

  it("a product's images and stock stay hidden together with the product", async () => {
    const draft = await seedProduct({ status: "draft" });
    await seedImage(draft.id, 0, "ready");
    await owner.insert(productStock).values({
      productId: draft.id,
      status: "ok",
      availableQty: 3,
      fetchedAt: new Date(),
    });
    expect(await failure(detail(buyerActor, draft.id))).toBeInstanceOf(
      NotFound,
    );
  });
});
