/**
 * The search index (D7-B1) against a real Postgres (RLS on, worker login) and a real Meilisearch (Testcontainers).
 *
 * This file writes its OWN index (`test_products_<run>`), never `products`. A reindex reads every visible product of
 * the shared test database — also other files' fixtures — so the assertions only look at this file's products.
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { searchClient, waitOk } from "@/server/search/client";
import type { ProductDocument } from "@/server/search/document";
import {
  pruneIndex,
  reindexProducts,
  syncProducts,
  type SearchOptions,
} from "@/server/search/sync";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, categories, categoryAttributes, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const indexName = `test_products_${run}`;
const options: SearchOptions = { index: indexName };
const index = () => searchClient().index<ProductDocument>(indexName);

const supplierA = `t_sA_${run}`;
const supplierB = `t_sB_${run}`;
const supplierS = `t_sS_${run}`; // suspended
const orgIds = [supplierA, supplierB, supplierS];

let rootId: string;
let leafId: string;
let otherLeafId: string;
const ids: Record<string, string> = {};
const mine = () => new Set(Object.values(ids));

const SKU_CODE = "QWERTZUIOPAS"; // one long token, so a one-letter change would be a typo match if typos were on

async function seedProduct(
  label: string,
  over: Partial<typeof products.$inferInsert> = {},
) {
  const [row] = await owner
    .insert(products)
    .values({
      supplierOrgId: supplierA,
      categoryId: leafId,
      sku: `S-${run}-${label}`,
      name: `Proizvod ${label}`,
      basePriceCents: 1000,
      vatRateBps: 2100,
      status: "active",
      attributes: {},
      ...over,
    })
    .returning({ id: products.id });
  ids[label] = row!.id;
  return row!.id;
}

/** This file's product ids among the hits of a search. */
async function found(q: string, params: Record<string, unknown> = {}) {
  const result = await index().search(q, { limit: 1000, ...params });
  return result.hits.map((h) => h.id).filter((id) => mine().has(id));
}

const labelsOf = (found: string[]) =>
  Object.entries(ids)
    .filter(([, id]) => found.includes(id))
    .map(([label]) => label)
    .sort();

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: "supplier" as const,
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: `Dobavljač ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );

  const path = `ts_${run}`;
  const cat = async (parentId: string | null, label: string, depth: number) => {
    const [row] = await owner
      .insert(categories)
      .values({
        parentId,
        path: parentId ? `${path}.${label}` : path,
        slug: `${path}-${label}`,
        name: `Kat ${label}`,
        depth,
      })
      .returning({ id: categories.id });
    return row!.id;
  };
  rootId = await cat(null, "root", 1);
  leafId = await cat(rootId, "leaf", 2);
  otherLeafId = await cat(rootId, "other", 2);

  await owner.insert(categoryAttributes).values([
    {
      categoryId: leafId,
      key: `cap_${run}`,
      label: "Zapremina",
      type: "number" as const,
      unit: "l",
      filterable: true,
      sortable: true,
    },
    {
      categoryId: leafId,
      key: `fin_${run}`,
      label: "Završna obrada",
      type: "enum" as const,
      filterable: true,
      options: [
        { value: "matte", label: "Mat" },
        { value: "gloss", label: "Sjaj" },
      ],
    },
    {
      categoryId: leafId,
      key: `note_${run}`,
      label: "Napomena",
      type: "text" as const,
    },
  ]);

  await seedProduct("cooler", {
    name: "Aparat za hlađenje pića",
    attributes: { [`cap_${run}`]: 150, [`fin_${run}`]: "matte" },
    basePriceCents: 120_000,
  });
  await seedProduct("bench", {
    name: "Klupa Đak",
    categoryId: otherLeafId,
    supplierOrgId: supplierB,
  });
  await seedProduct("code", { sku: SKU_CODE, name: "Šifra test" });
  await seedProduct("draft", { name: "Nacrt hlađenje", status: "draft" });
  await seedProduct("archived", {
    name: "Arhiva hlađenje",
    status: "archived",
  });
  await seedProduct("suspended", {
    name: "Suspendovan hlađenje",
    supplierOrgId: supplierS,
  });

  await reindexProducts(options);
}, 120_000);

afterAll(async () => {
  await searchClient().deleteIndexIfExists(indexName);
  await owner.execute(
    sql`delete from products where supplier_org_id in (${sql.join(
      orgIds.map((o) => sql`${o}`),
      sql`, `,
    )})`,
  );
  await owner.execute(
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${`ts_${run}`}::ltree)`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${`ts_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`ts_${run}`}::ltree`,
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

describe("visibility: only active products of approved suppliers are in the index", () => {
  it("a reindex adds the visible products and leaves out draft, archived and a suspended supplier's", async () => {
    expect(labelsOf(await found(""))).toEqual(["bench", "code", "cooler"]);
  });

  it("a product that stops being visible is removed by a sync, and comes back when it is visible again", async () => {
    await owner
      .update(products)
      .set({ status: "draft" })
      .where(eq(products.id, ids.cooler!));
    expect(await syncProducts([ids.cooler!], options)).toEqual({
      indexed: 0,
      removed: 1,
    });
    expect(labelsOf(await found(""))).toEqual(["bench", "code"]);

    await owner
      .update(products)
      .set({ status: "active" })
      .where(eq(products.id, ids.cooler!));
    expect(await syncProducts([ids.cooler!], options)).toEqual({
      indexed: 1,
      removed: 0,
    });
    expect(labelsOf(await found(""))).toEqual(["bench", "code", "cooler"]);
  });

  it("a supplier that is suspended loses its products at the next sync", async () => {
    await owner
      .update(orgProfiles)
      .set({ status: "suspended" })
      .where(eq(orgProfiles.organizationId, supplierB));
    try {
      await syncProducts([ids.bench!], options);
      expect(labelsOf(await found(""))).toEqual(["code", "cooler"]);
    } finally {
      await owner
        .update(orgProfiles)
        .set({ status: "approved" })
        .where(eq(orgProfiles.organizationId, supplierB));
      await syncProducts([ids.bench!], options);
    }
    expect(labelsOf(await found(""))).toContain("bench");
  });

  it("a reindex removes a document that is no longer visible (or never existed)", async () => {
    const ghost = randomUUID();
    await waitOk(
      index().addDocuments([{ id: ghost } as ProductDocument], {
        primaryKey: "id",
      }),
    );
    await reindexProducts(options);
    const all = await index().search("", { limit: 1000 });
    expect(all.hits.map((h) => h.id)).not.toContain(ghost);
  });

  it("the reindex's last step asks Postgres before removing: a product that became visible while it ran stays, a ghost goes", async () => {
    const ghost = randomUUID();
    await waitOk(
      index().addDocuments([{ id: ghost } as ProductDocument], {
        primaryKey: "id",
      }),
    );
    expect(labelsOf(await found(""))).toContain("cooler");
    // What the reindex read at its start, without the cooler: as if it was activated (and synced) just after that.
    const keep = new Set(Object.values(ids).filter((id) => id !== ids.cooler));
    await pruneIndex(keep, options);
    const all = (await index().search("", { limit: 1000 })).hits.map(
      (h) => h.id,
    );
    expect(all).toContain(ids.cooler);
    expect(all).not.toContain(ghost);
  });
});

describe("search behaviour", () => {
  it('"hladjenje", "hlađenje" and "hladenje" all find the cooler', async () => {
    for (const q of ["hladjenje", "hlađenje", "hladenje"]) {
      expect(labelsOf(await found(q)), q).toEqual(["cooler"]);
    }
  });

  it('a short word: "djak" and "Đak" find the bench (no typo tolerance helps a 4-letter word)', async () => {
    expect(labelsOf(await found("djak"))).toEqual(["bench"]);
    expect(labelsOf(await found("Đak"))).toEqual(["bench"]);
  });

  it("typos are tolerated in names but not in a SKU", async () => {
    expect(labelsOf(await found("aparat"))).toEqual(["cooler"]);
    expect(labelsOf(await found("aparst"))).toEqual(["cooler"]); // one typo in a name
    expect(labelsOf(await found(SKU_CODE))).toEqual(["code"]);
    expect(
      labelsOf(
        await found(SKU_CODE.replace(/S$/, "D"), { matchingStrategy: "all" }),
      ),
    ).toEqual([]); // one typo in a SKU
  });

  it("filters by category subtree, attribute and price, and counts per supplier", async () => {
    expect(
      labelsOf(
        await found("", { filter: `category_ancestor_ids = "${rootId}"` }),
      ),
    ).toEqual(["bench", "code", "cooler"]);
    expect(
      labelsOf(
        await found("", { filter: `category_ancestor_ids = "${otherLeafId}"` }),
      ),
    ).toEqual(["bench"]);
    expect(
      labelsOf(await found("", { filter: `attr_cap_${run} >= 100` })),
    ).toEqual(["cooler"]);
    expect(
      labelsOf(await found("", { filter: `attr_fin_${run} = "matte"` })),
    ).toEqual(["cooler"]);
    expect(
      labelsOf(await found("", { filter: "price_cents > 100000" })),
    ).toContain("cooler");

    const facets = await index().search("", {
      filter: `category_ancestor_ids = "${rootId}"`,
      facets: ["supplier_org_id"],
    });
    expect(facets.facetDistribution?.supplier_org_id).toEqual({
      [supplierA]: 2,
      [supplierB]: 1,
    });
  });

  it("the index settings: attribute filters from the definitions, no typos on SKU / GTIN, ids only", async () => {
    const settings = await index().getSettings();
    expect(settings.filterableAttributes).toEqual(
      expect.arrayContaining([`attr_cap_${run}`, `attr_fin_${run}`]),
    );
    expect(settings.filterableAttributes).not.toContain(`attr_note_${run}`);
    expect(settings.sortableAttributes).toContain(`attr_cap_${run}`);
    expect(settings.typoTolerance?.disableOnAttributes).toEqual(
      expect.arrayContaining(["sku", "gtin"]),
    );
    expect(settings.displayedAttributes).toEqual(["id"]);

    const hit = (await index().search("aparat", { limit: 1 })).hits[0];
    expect(Object.keys(hit ?? {})).toEqual(["id"]);
  });
});
