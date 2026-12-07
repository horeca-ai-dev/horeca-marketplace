/**
 * searchProducts (D7-B2b) against a real Postgres (RLS on) and a real Meilisearch (Testcontainers).
 *
 * Its OWN index (`test_search_<run>`), filled by a reindex in beforeAll. A reindex also brings other files' visible
 * products, so every search here is limited to this file's category tree or suppliers, or uses its unique token.
 *
 *   Root ─┬─ L1 (attributes: cap number, fin enum, nf boolean, note text, old inactive)
 *         │    p1 A 100 000  cap 150 matte  nf true   (low stock, an image)
 *         │    p2 A 200 000  cap 300 gloss  nf false
 *         │    p3 B  50 000  cap 200 matte  nf true
 *         │    p7 B  75 000  cap 250 brushed nf false
 *         ├─ L2   p4 B 1 000
 *         └─ Dead (inactive) ─ Child (active)
 *   Not visible: p5 of the suspended supplier S, p6 a draft of A.
 */
import { randomBytes, randomInt } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { SearchProductsInput } from "@/lib/schemas/search";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import type { Actor } from "@/server/domain/actor";
import { NotFound, Validation } from "@/server/domain/errors";
import { searchClient } from "@/server/search/client";
import { searchProducts } from "@/server/search/search-products";
import { reindexProducts } from "@/server/search/sync";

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
const indexName = `test_search_${run}`;
const options = { index: indexName };

const supplierA = `t_qA_${run}`;
const supplierB = `t_qB_${run}`;
const supplierS = `t_qS_${run}`; // suspended
const buyer = `t_qBuy_${run}`;
const orgIds = [supplierA, supplierB, supplierS, buyer];
const actor = (orgId: string, orgType: Actor["orgType"]): Actor => ({
  userId: `u_${orgId}`,
  orgId,
  orgType,
  role: "owner",
});
const buyerActor = actor(buyer, "buyer");

const token = `qq${run}`;
const cap = `cap_${run}`;
const fin = `fin_${run}`;
const nf = `nf_${run}`;
const note = `note_${run}`;
const old = `old_${run}`;

const cat: Record<string, string> = {};
const p: Record<string, string> = {};
const labelOf = (id: string) =>
  Object.entries(p).find(([, v]) => v === id)?.[0] ?? id;
const labels = (items: { id: string }[]) => items.map((i) => labelOf(i.id));

const search = (filters: SearchProductsInput, who: Actor = buyerActor) =>
  searchProducts(who, filters, options);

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
  const names: Record<string, string> = {
    [supplierA]: "Alfa Gastro d.o.o.",
    [supplierB]: "Beta Oprema d.o.o.",
    [supplierS]: "Sigma d.o.o.",
    [buyer]: "Hotel d.o.o.",
  };
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: names[id]!,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );

  const root = `tq_${run}`;
  const addCategory = async (
    label: string,
    parent: string | null,
    path: string,
    depth: number,
    position: number,
    isActive = true,
  ) => {
    const [row] = await owner
      .insert(categories)
      .values({
        parentId: parent,
        path,
        slug: `${root}-${label}`,
        name: `Kat ${label}`,
        depth,
        position,
        isActive,
      })
      .returning({ id: categories.id });
    cat[label] = row!.id;
  };
  await addCategory("root", null, root, 1, 0);
  await addCategory("L1", cat.root!, `${root}.l1`, 2, 0);
  await addCategory("L2", cat.root!, `${root}.l2`, 2, 1);
  await addCategory("Dead", cat.root!, `${root}.dead`, 2, 2, false);
  await addCategory("Child", cat.Dead!, `${root}.dead.child`, 3, 0);

  const def = (
    key: string,
    type: "number" | "enum" | "boolean" | "text",
    position: number,
    over: Partial<typeof categoryAttributes.$inferInsert> = {},
  ) => ({
    categoryId: cat.L1!,
    key,
    label: `Oznaka ${key.split("_")[0]}`,
    type,
    position,
    filterable: type !== "text",
    ...over,
  });
  await owner.insert(categoryAttributes).values([
    def(cap, "number", 0, { unit: "l", sortable: true }),
    def(fin, "enum", 1, {
      options: [
        { value: "matte", label: "Mat" },
        { value: "gloss", label: "Sjaj" },
        { value: "brushed", label: "Brušeno" },
      ],
    }),
    def(nf, "boolean", 2),
    def(note, "text", 3),
    def(old, "number", 4, { isActive: false }),
  ]);

  let minute = 0;
  const add = async (
    label: string,
    over: Partial<typeof products.$inferInsert>,
  ) => {
    minute += 1;
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId: supplierA,
        categoryId: cat.L1!,
        sku: `Q-${run}-${label}`,
        name: `Proizvod ${label} ${token}`,
        basePriceCents: 1000,
        vatRateBps: 2100,
        status: "active",
        attributes: {},
        createdAt: new Date(Date.UTC(2026, 10, 1, 0, minute)),
        ...over,
      })
      .returning({ id: products.id });
    p[label] = row!.id;
  };
  await add("p1", {
    name: `Frižider za hlađenje ${token}`,
    basePriceCents: 100_000,
    attributes: { [cap]: 150, [fin]: "matte", [nf]: true, [old]: 1 },
  });
  await add("p2", {
    name: `Bar frižider ${token}`,
    basePriceCents: 200_000,
    attributes: { [cap]: 300, [fin]: "gloss", [nf]: false },
  });
  await add("p3", {
    supplierOrgId: supplierB,
    name: `Zamrzivač ${token}`,
    // "frižider" only in the description: matched, but less relevant than p1 / p2 (name) — MR-D2's sort test.
    description: "Kombinacija: frižider gore, zamrzivač dolje.",
    basePriceCents: 50_000,
    attributes: { [cap]: 200, [fin]: "matte", [nf]: true },
  });
  await add("p4", {
    supplierOrgId: supplierB,
    categoryId: cat.L2!,
    name: `Čaša ${token}`,
    basePriceCents: 1_000,
  });
  await add("p5", { supplierOrgId: supplierS, name: `Sigma ${token}` });
  await add("p6", { status: "draft", name: `Nacrt ${token}` });
  await add("p7", {
    supplierOrgId: supplierB,
    name: `Vitrina ${token}`,
    // Starts like p1's SKU: "Q-…-p1" must still find p1 only (an exact SKU, not a prefix of the last word).
    sku: `Q-${run}-p17`,
    basePriceCents: 75_000,
    attributes: { [cap]: 250, [fin]: "brushed", [nf]: false },
  });

  const [image] = await owner
    .insert(productImages)
    .values({
      productId: p.p1!,
      supplierOrgId: supplierA,
      position: 0,
      alt: "Glavna",
      originalKey: `products/${run}/original`,
      contentType: "image/jpeg",
      sizeBytes: 1000,
      status: "ready",
    })
    .returning({ id: productImages.id });
  p.image = image!.id;
  await owner.insert(productStock).values({
    productId: p.p1!,
    status: "ok",
    availableQty: 3,
    fetchedAt: new Date(),
  });

  await reindexProducts(options);
}, 120_000);

afterAll(async () => {
  await searchClient().deleteIndexIfExists(indexName);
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
  await owner.execute(sql`delete from products where id in (${mine})`);
  await owner.execute(
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${`tq_${run}`}::ltree)`,
  );
  for (const depth of [3, 2, 1]) {
    await owner.execute(
      sql`delete from categories where path <@ ${`tq_${run}`}::ltree and depth = ${depth}`,
    );
  }
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await ownerPool.end();
  await closeDb();
});

describe("results", () => {
  it("a category means the category and everything below it; only visible products; newest first without a query", async () => {
    const result = await search({ categoryId: cat.root });
    expect(labels(result.items)).toEqual(["p7", "p4", "p3", "p2", "p1"]);
    expect(result.total).toBe(5);
    expect(labels((await search({ categoryId: cat.L2 })).items)).toEqual([
      "p4",
    ]);
  });

  it("a card comes from Postgres: names, price, stock badge, main image", async () => {
    const result = await search({ categoryId: cat.root, q: "hlađenje" });
    expect(result.items).toEqual([
      {
        id: p.p1,
        supplierOrgId: supplierA,
        supplierName: "Alfa Gastro d.o.o.",
        categoryId: cat.L1,
        categoryName: "Kat L1",
        sku: `Q-${run}-p1`,
        name: `Frižider za hlađenje ${token}`,
        brand: null,
        unit: "piece",
        basePriceCents: 100_000,
        vatRateBps: 2100,
        minOrderQty: 1,
        orderStep: 1,
        stock: "low_stock",
        mainImage: { imageId: p.image, alt: "Glavna" },
      },
    ]);
  });

  it('"hladjenje" finds what "hlađenje" finds', async () => {
    expect(
      labels((await search({ categoryId: cat.root, q: "hladjenje" })).items),
    ).toEqual(["p1"]);
  });

  it("every kind of organization searches the same catalogue", async () => {
    for (const who of [
      actor(supplierB, "supplier"),
      actor(`t_qPlat_${run}`, "platform"),
    ]) {
      expect(labels((await search({ categoryId: cat.L2 }, who)).items)).toEqual(
        ["p4"],
      );
    }
  });
});

describe("filters", () => {
  it("price range, both ends included", async () => {
    const result = await search({
      categoryId: cat.root,
      minPriceCents: 75_000,
      maxPriceCents: 100_000,
    });
    expect(labels(result.items).sort()).toEqual(["p1", "p7"]);
  });

  it("suppliers: any of them", async () => {
    const result = await search({
      categoryId: cat.root,
      supplierIds: [supplierA],
    });
    expect(labels(result.items).sort()).toEqual(["p1", "p2"]);
  });

  it("attributes: enum = any of the values, boolean, number range; different attributes all apply", async () => {
    const by = async (attributes: SearchProductsInput["attributes"]) =>
      labels((await search({ categoryId: cat.L1, attributes })).items).sort();
    expect(await by({ [fin]: ["matte", "brushed"] })).toEqual([
      "p1",
      "p3",
      "p7",
    ]);
    expect(await by({ [nf]: true })).toEqual(["p1", "p3"]);
    expect(await by({ [cap]: { min: 200, max: 260 } })).toEqual(["p3", "p7"]);
    expect(await by({ [fin]: ["matte"], [cap]: { min: 160 } })).toEqual(["p3"]);
  });
});

describe("facets (a facet is counted without its own choice)", () => {
  it("sub-categories of the chosen category with counts; inactive ones left out", async () => {
    const result = await search({ categoryId: cat.root });
    expect(result.facets.categories).toEqual([
      { id: cat.L1, name: "Kat L1", count: 4 },
      { id: cat.L2, name: "Kat L2", count: 1 },
    ]);
  });

  it("suppliers: ticking A keeps B's count; names come from Postgres, sorted", async () => {
    const result = await search({
      categoryId: cat.root,
      supplierIds: [supplierA],
    });
    expect(result.facets.suppliers).toEqual([
      { id: supplierA, name: "Alfa Gastro d.o.o.", count: 2 },
      { id: supplierB, name: "Beta Oprema d.o.o.", count: 3 },
    ]);
  });

  it("a selected supplier with no result is still listed, with 0", async () => {
    const result = await search({
      categoryId: cat.L2,
      supplierIds: [supplierA],
    });
    expect(result.items).toEqual([]);
    expect(result.facets.suppliers).toContainEqual({
      id: supplierA,
      name: "Alfa Gastro d.o.o.",
      count: 0,
    });
  });

  it("price range and number min / max ignore their own choice", async () => {
    const result = await search({
      categoryId: cat.L1,
      minPriceCents: 150_000,
      attributes: { [cap]: { min: 290 } },
    });
    expect(labels(result.items)).toEqual(["p2"]);
    // Without its own minimum, the price range covers what the cap filter allows: only p2 (200 000).
    expect(result.facets.priceRange).toEqual({
      minCents: 200_000,
      maxCents: 200_000,
    });
    // Without its own range, cap spans what the price filter allows: p2 (300) only.
    const capFacet = result.facets.attributes.find((a) => a.key === cap);
    expect(capFacet).toMatchObject({ type: "number", min: 300, max: 300 });

    const open = await search({ categoryId: cat.L1 });
    expect(open.facets.priceRange).toEqual({
      minCents: 50_000,
      maxCents: 200_000,
    });
    expect(open.facets.attributes.find((a) => a.key === cap)).toEqual({
      key: cap,
      label: "Oznaka cap",
      type: "number",
      unit: "l",
      min: 150,
      max: 300,
    });
  });

  it("attribute facets: only the active filterable ones of the category, in order; enum labels; a chosen option at 0 stays", async () => {
    const result = await search({
      categoryId: cat.L1,
      maxPriceCents: 60_000, // only p3 (matte)
      attributes: { [fin]: ["brushed"] },
    });
    expect(result.items).toEqual([]);
    expect(result.facets.attributes.map((a) => a.key)).toEqual([cap, fin, nf]);
    expect(result.facets.attributes.find((a) => a.key === fin)).toEqual({
      key: fin,
      label: "Oznaka fin",
      type: "enum",
      unit: null,
      values: [
        { value: "matte", label: "Mat", count: 1 },
        { value: "brushed", label: "Brušeno", count: 0 },
      ],
    });
    // No result has a cap value here: the number facet is still returned (its input must not vanish), bounds null.
    expect(result.facets.attributes.find((a) => a.key === cap)).toEqual({
      key: cap,
      label: "Oznaka cap",
      type: "number",
      unit: "l",
      min: null,
      max: null,
    });
    const open = await search({ categoryId: cat.L1 });
    expect(open.facets.attributes.find((a) => a.key === nf)).toEqual({
      key: nf,
      label: "Oznaka nf",
      type: "boolean",
      trueCount: 2,
      falseCount: 2,
    });
  });

  it("no category, no attribute facets", async () => {
    const result = await search({ q: token });
    expect(result.facets.attributes).toEqual([]);
    expect(result.facets.categories.map((c) => c.id)).toContain(cat.root);
  });
});

describe("stale and wrong filters", () => {
  it("an unknown category, an inactive one, and one under an inactive parent are NotFound", async () => {
    for (const categoryId of [
      "99999999-9999-4999-8999-999999999999",
      cat.Dead,
      cat.Child,
    ]) {
      expect(await failure(search({ categoryId }))).toBeInstanceOf(NotFound);
    }
  });

  it("a stale attribute (inactive, text, unknown) and an invisible supplier are ignored and reported", async () => {
    const result = await search({
      categoryId: cat.L1,
      supplierIds: [supplierS, "t_nobody", supplierB],
      attributes: {
        [old]: { min: 1 },
        [note]: ["x"],
        [`ghost_${run}`]: true,
        [nf]: true,
      },
    });
    expect(labels(result.items)).toEqual(["p3"]); // B and nf = true still apply
    expect(result.ignoredFilters).toEqual({
      attributes: [old, note, `ghost_${run}`],
      suppliers: [supplierS, "t_nobody"],
    });
    expect((await search({ categoryId: cat.L1 })).ignoredFilters).toEqual({
      attributes: [],
      suppliers: [],
    });
  });

  it("a filter of the wrong shape for its attribute is a Validation error", async () => {
    for (const attributes of [
      { [fin]: { min: 1 } },
      { [fin]: ["no_such_option"] },
      { [nf]: ["true"] },
      { [cap]: true },
    ]) {
      expect(
        await failure(search({ categoryId: cat.L1, attributes })),
      ).toBeInstanceOf(Validation);
    }
  });
});

describe("sort and pages", () => {
  it("price, name and newest, both directions", async () => {
    const order = async (
      sort: SearchProductsInput["sort"],
      dir?: "asc" | "desc",
    ) => labels((await search({ categoryId: cat.root, sort, dir })).items);
    expect(await order("price")).toEqual(["p4", "p3", "p7", "p1", "p2"]);
    expect(await order("price", "desc")).toEqual([
      "p2",
      "p1",
      "p7",
      "p3",
      "p4",
    ]);
    expect(await order("newest")).toEqual(["p7", "p4", "p3", "p2", "p1"]);
    expect(await order("newest", "asc")).toEqual([
      "p1",
      "p2",
      "p3",
      "p4",
      "p7",
    ]);
    // Names: "Bar…", "Čaša…", "Frižider…", "Vitrina…", "Zamrzivač…" — Meilisearch orders by the folded name.
    expect(await order("name")).toEqual(["p2", "p4", "p1", "p7", "p3"]);
  });

  // MR-D2: `sort` right after `words`. Before, a sort only ordered products of EQUAL relevance, so with search text
  // the match in p3's description came after the name matches whatever the price.
  it("with search text, price and name sort every product that matches the words", async () => {
    const order = async (
      q: string,
      sort: SearchProductsInput["sort"],
      dir?: "asc" | "desc",
    ) => labels((await search({ categoryId: cat.root, q, sort, dir })).items);
    // p1 „Frižider za hlađenje" 1 000 €, p2 „Bar frižider" 2 000 €, p3 „Zamrzivač" (description) 500 €.
    expect(await order("frižider", "relevance")).toEqual(["p1", "p2", "p3"]);
    expect(await order("frižider", "price")).toEqual(["p3", "p1", "p2"]);
    expect(await order("frižider", "price", "desc")).toEqual([
      "p2",
      "p1",
      "p3",
    ]);
    expect(await order("frižider", "name")).toEqual(["p2", "p1", "p3"]);
    // Every product matches the token, at a different place in its name: „Čaša" still between „Bar" and „Frižider".
    expect(await order(token, "name")).toEqual(["p2", "p4", "p1", "p7", "p3"]);
  });

  it("pages", async () => {
    const page2 = await search({
      categoryId: cat.root,
      sort: "price",
      page: 2,
      pageSize: 2,
    });
    expect(labels(page2.items)).toEqual(["p7", "p1"]);
    expect([page2.total, page2.page, page2.pageSize]).toEqual([5, 2, 2]);
    expect(
      (await search({ categoryId: cat.root, page: 9, pageSize: 2 })).items,
    ).toEqual([]);
  });
});

describe("a query that looks like a code (MR-D2)", () => {
  it("finds exactly that SKU, in any letter case — not every SKU that starts the same", async () => {
    const sku = `Q-${run}-p1`;
    expect(
      labels((await search({ categoryId: cat.root, q: sku })).items),
    ).toEqual(["p1"]);
    expect(
      labels(
        (await search({ categoryId: cat.root, q: sku.toLowerCase() })).items,
      ),
    ).toEqual(["p1"]);
  });

  it("no SKU is equal: every word of the code must match", async () => {
    // Part of p2's SKU: no exact SKU, but both words are in p2's SKU only.
    expect(
      labels((await search({ categoryId: cat.root, q: `${run}-p2` })).items),
    ).toEqual(["p2"]);
    // Before, Meilisearch dropped "p9" and returned every product of this run.
    expect(
      (await search({ categoryId: cat.root, q: `Q-${run}-p9` })).items,
    ).toEqual([]);
  });
});

describe("Postgres has the last word", () => {
  it("a hit that is no longer visible (the index has not caught up yet) is left out", async () => {
    await owner
      .update(products)
      .set({ status: "draft" })
      .where(eq(products.id, p.p2!)); // no sync job processed
    const result = await search({ categoryId: cat.root });
    expect(labels(result.items)).toEqual(["p7", "p4", "p3", "p1"]);
    expect(result.total).toBe(5); // Meilisearch's count until the sync runs
  });

  it("a supplier suspended a moment ago is not offered as a facet — not even to a buyer with a contract with it", async () => {
    // Since migration 0009 a buyer may read the profile of a supplier it has a contract with, whatever its status;
    // the supplier names of a search must still be approved suppliers only (the query says so itself).
    const users = [`u_${buyer}`, `u_${supplierB}`];
    await owner.insert(schema.user).values(
      users.map((id) => ({
        id,
        name: id,
        email: `${id.toLowerCase()}@example.test`,
      })),
    );
    await owner.insert(schema.supplierAgreements).values({
      buyerOrgId: buyer,
      supplierOrgId: supplierB,
      status: "active",
      requestedByUserId: users[0]!,
      decidedByUserId: users[1]!,
      decidedAt: new Date(),
    });
    await owner
      .update(orgProfiles)
      .set({ status: "suspended" })
      .where(eq(orgProfiles.organizationId, supplierB)); // no sync job processed
    try {
      const result = await search({ categoryId: cat.root });
      expect(result.facets.suppliers.map((s) => s.id)).toEqual([supplierA]);
    } finally {
      await owner
        .update(orgProfiles)
        .set({ status: "approved" })
        .where(eq(orgProfiles.organizationId, supplierB));
      await owner
        .delete(schema.supplierAgreements)
        .where(eq(schema.supplierAgreements.buyerOrgId, buyer));
      await owner.delete(schema.user).where(inArray(schema.user.id, users));
    }
  });
});
