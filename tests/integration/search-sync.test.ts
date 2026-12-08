/**
 * Search sync jobs (D7-B1b) against a real Postgres (RLS on) and a real Meilisearch (Testcontainers):
 * the product services enqueue `search.sync` in the caller's transaction, and the processor — called the way the
 * worker calls it, with the payloads read back from pg-boss — brings the index up to date.
 *
 * Writes its OWN index (`test_sync_<run>`), never `products`.
 */
import { randomBytes, randomInt } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type { CreateProductInput } from "@/lib/schemas/product";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  createProduct,
  setProductStatus,
  updateProduct,
} from "@/server/domain/products";
import { stopWebBoss } from "@/server/jobs/boss";
import type { Payload } from "@/server/jobs/queues";
import { processSearchSync } from "@/server/jobs/search-sync";
import { searchClient } from "@/server/search/client";
import type { ProductDocument } from "@/server/search/document";
import {
  enqueueCategorySearchSync,
  enqueueSupplierSearchSync,
} from "@/server/search/sync-jobs";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, categories, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const indexName = `test_sync_${run}`;
const options = { index: indexName };
const index = () => searchClient().index<ProductDocument>(indexName);

const supplierA = `t_yA_${run}`;
const orgIds = [supplierA];
const ownerA: Actor = {
  userId: `u_${supplierA}`,
  orgId: supplierA,
  orgType: "supplier",
  role: "owner",
};
const as = <T>(fn: (tx: Tx) => Promise<T>) => withTx(ownerA, fn);

let rootId: string;
let leafId: string;
let n = 0;
/** A word only this file's products contain, so searches see nothing else. */
const token = `zx${run}`;

const input = (over: Partial<CreateProductInput> = {}): CreateProductInput => ({
  sku: `Y-${run}-${(n += 1)}`,
  categoryId: leafId,
  name: `Rashladni ormar ${token}`,
  unit: "piece",
  minOrderQty: 1,
  orderStep: 1,
  basePriceCents: 10_000,
  vatRateBps: 2100,
  ...over,
});

/** The editable fields only (the SKU never changes after creation). */
const editable = (over: Partial<CreateProductInput> = {}) => {
  const { sku, ...rest } = input(over);
  void sku;
  return rest;
};

/** Ids of this supplier's ACTIVE products, from Postgres — what the index must hold for it. */
const activeIds = async () =>
  (
    await owner
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.supplierOrgId, supplierA),
          eq(products.status, "active"),
        ),
      )
  ).map((r) => r.id);

type SyncPayload = Payload<"search.sync">;

/** The search.sync payloads waiting in pg-boss that mention this value (as the worker would fetch them). */
async function jobs(key: string, value: string): Promise<SyncPayload[]> {
  const res = await owner.execute<{ data: SyncPayload }>(
    sql`select data from pgboss.job where name = 'search.sync' and data->>${key} = ${value} order by created_on`,
  );
  return res.rows.map((r) => r.data);
}

const inIndex = async (q = token) =>
  (await index().search(q, { limit: 100 })).hits.map((h) => h.id);

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values({
    organizationId: supplierA,
    type: "supplier",
    status: "approved",
    legalName: `Firma ${supplierA}`,
    taxId: String(randomInt(10_000_000, 99_999_999)),
    addressLine: "Ulica 1",
    city: "Podgorica",
    postalCode: "81000",
    contactEmail: `${supplierA}@example.test`,
  });
  await owner.transaction((tx) => seedSettings(tx)); // vat_rates_bps; idempotent

  const path = `ty_${run}`;
  const [root] = await owner
    .insert(categories)
    .values({ path, slug: `${path}-root`, name: "Stara kategorija", depth: 1 })
    .returning({ id: categories.id });
  rootId = root!.id;
  const [leaf] = await owner
    .insert(categories)
    .values({
      parentId: rootId,
      path: `${path}.leaf`,
      slug: `${path}-leaf`,
      name: "List",
      depth: 2,
    })
    .returning({ id: categories.id });
  leafId = leaf!.id;
});

afterAll(async () => {
  await searchClient().deleteIndexIfExists(indexName);
  await owner.execute(
    sql`delete from products where supplier_org_id in (${sql.join(
      orgIds.map((o) => sql`${o}`),
      sql`, `,
    )})`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${`ty_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`ty_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

describe("the product services enqueue search.sync in the caller's transaction", () => {
  it("creating a product enqueues nothing (a new product is a draft, never in the index)", async () => {
    const created = await as((tx) => createProduct(tx, ownerA, input()));
    expect(await jobs("productId", created.id)).toEqual([]);
  });

  it("updating and changing the status each enqueue one job naming only the product", async () => {
    const created = await as((tx) => createProduct(tx, ownerA, input()));
    await as((tx) =>
      updateProduct(
        tx,
        ownerA,
        created.id,
        editable({ name: `Novo ime ${token}` }),
      ),
    );
    expect(await jobs("productId", created.id)).toEqual([
      { productId: created.id },
    ]);
    await as((tx) =>
      setProductStatus(tx, ownerA, {
        productId: created.id,
        event: "activate",
      }),
    );
    expect(await jobs("productId", created.id)).toHaveLength(2);
  });

  it("a rolled-back change leaves no job", async () => {
    const created = await as((tx) => createProduct(tx, ownerA, input()));
    await expect(
      as(async (tx) => {
        await setProductStatus(tx, ownerA, {
          productId: created.id,
          event: "activate",
        });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await jobs("productId", created.id)).toEqual([]);
  });

  it("the supplier and category helpers enqueue their own kind of job", async () => {
    await as((tx) => enqueueSupplierSearchSync(tx, supplierA));
    await as((tx) => enqueueCategorySearchSync(tx, rootId));
    expect(await jobs("supplierOrgId", supplierA)).toEqual([
      { supplierOrgId: supplierA },
    ]);
    expect(await jobs("categoryId", rootId)).toEqual([{ categoryId: rootId }]);
  });

  it("every search.sync job is retried 5 times with a growing wait, from 30 s up to 10 minutes (Meilisearch down)", async () => {
    const created = await as((tx) => createProduct(tx, ownerA, input()));
    await as((tx) =>
      updateProduct(
        tx,
        ownerA,
        created.id,
        editable({ name: `Ponovo ${token}` }),
      ),
    );
    await as((tx) => enqueueSupplierSearchSync(tx, supplierA));
    await as((tx) => enqueueCategorySearchSync(tx, rootId));
    const res = await owner.execute<Record<string, unknown>>(
      sql`select retry_limit, retry_delay, retry_backoff, retry_delay_max from pgboss.job
          where name = 'search.sync' and (data->>'productId' = ${created.id}
            or data->>'supplierOrgId' = ${supplierA} or data->>'categoryId' = ${rootId})`,
    );
    expect(res.rows.length).toBeGreaterThanOrEqual(3);
    for (const row of res.rows) {
      expect(row).toEqual({
        retry_limit: 5,
        retry_delay: 30,
        retry_backoff: true,
        retry_delay_max: 600,
      });
    }
  });
});

describe("processSearchSync: the jobs bring the index up to date", () => {
  it("activating a product puts it in the index (settings applied to a fresh index first); deactivating takes it out", async () => {
    const created = await as((tx) =>
      createProduct(tx, ownerA, input({ name: `Vitrina ${token} jedan` })),
    );
    await as((tx) =>
      setProductStatus(tx, ownerA, {
        productId: created.id,
        event: "activate",
      }),
    );
    await processSearchSync(await jobs("productId", created.id), options);
    expect(await inIndex()).toContain(created.id);
    expect((await index().getSettings()).displayedAttributes).toEqual(["id"]);

    await as((tx) =>
      setProductStatus(tx, ownerA, {
        productId: created.id,
        event: "deactivate",
      }),
    );
    await processSearchSync(await jobs("productId", created.id), options);
    expect(await inIndex()).not.toContain(created.id);
  });

  it("the same product named several times in a batch is synced once", async () => {
    const created = await as((tx) => createProduct(tx, ownerA, input()));
    await as((tx) =>
      setProductStatus(tx, ownerA, {
        productId: created.id,
        event: "activate",
      }),
    );
    const payload = { productId: created.id };
    expect(
      await processSearchSync([payload, payload, payload], options),
    ).toEqual({ indexed: 1, removed: 0 });
  });

  it("a supplier job re-checks every product of the supplier: suspended → all out, reinstated → every active one in", async () => {
    // Some active products were never synced (their jobs were not processed above): the supplier job finds them too.
    const active = (await activeIds()).sort();
    expect(active.length).toBeGreaterThan(1);

    await owner
      .update(orgProfiles)
      .set({ status: "suspended" })
      .where(eq(orgProfiles.organizationId, supplierA));
    await processSearchSync([{ supplierOrgId: supplierA }], options);
    expect(await inIndex()).toEqual([]);

    await owner
      .update(orgProfiles)
      .set({ status: "approved" })
      .where(eq(orgProfiles.organizationId, supplierA));
    await processSearchSync([{ supplierOrgId: supplierA }], options);
    expect((await inIndex()).sort()).toEqual(active);
  });

  it("a category job re-indexes every product below it: a renamed root category is found by its new name", async () => {
    const newName = `Nova ${token}kat`;
    expect(await inIndex(newName)).toEqual([]);
    await owner
      .update(categories)
      .set({ name: newName })
      .where(eq(categories.id, rootId));
    await processSearchSync([{ categoryId: rootId }], options);
    const hits = await inIndex(`${token}kat`);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.sort()).toEqual((await inIndex()).sort());
  });

  it("a category job after a deactivation re-syncs every product below it, and they stay in the index (decided 05.12, MR-D3)", async () => {
    const before = (await inIndex()).sort();
    expect(before.length).toBeGreaterThan(0);
    await owner
      .update(categories)
      .set({ isActive: false })
      .where(eq(categories.id, rootId));
    try {
      await processSearchSync([{ categoryId: rootId }], options);
      // A deactivated category only leaves the tree, the pickers and the filter; its products stay visible.
      expect((await inIndex()).sort()).toEqual(before);
    } finally {
      await owner
        .update(categories)
        .set({ isActive: true })
        .where(eq(categories.id, rootId));
    }
  });

  it("a job for a product that no longer exists removes nothing it should not and does not fail", async () => {
    const before = (await inIndex()).sort();
    await expect(
      processSearchSync(
        [{ productId: "99999999-9999-4999-8999-999999999999" }],
        options,
      ),
    ).resolves.toEqual({ indexed: 0, removed: 1 });
    expect((await inIndex()).sort()).toEqual(before);
  });
});
