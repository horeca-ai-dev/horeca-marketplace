/**
 * Stock sync (D7-B3) against a real Postgres (RLS on, worker login) and the REAL mock supplier API (mock-services'
 * own HTTP server, started here on a random port). The processor is called the way the worker calls it, limited to
 * this file's suppliers so other files' products never get stock rows.
 *
 *   A (approved, API up):  A-OUT 0 · A-LOW 3 · A-MANY 100 (the mock's default) · a draft
 *   D (approved, API down): D-1
 *   S (suspended):          S-1 — never asked
 */
import { randomBytes, randomInt } from "node:crypto";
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
import { processStockSync } from "@/server/jobs/stock-sync";
import { createLogger } from "@/server/logger";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, productStock, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_kA_${run}`;
const supplierD = `t_kD_${run}`;
const supplierS = `t_kS_${run}`;
const orgIds = [supplierA, supplierD, supplierS];
const sync = () => processStockSync({ supplierOrgIds: orgIds });

const KEY = `stock-test-key-${run}`;
const behaviour: Record<string, { mode: "normal" } | { mode: "down" }> = {
  [supplierD]: { mode: "down" },
};
const store = createStockStore({
  seed: {
    [supplierA]: [
      { sku: "A-OUT", startingQty: 0 },
      { sku: "A-LOW", startingQty: 3 },
    ],
  },
  defaultQty: 100,
  behaviour,
});
const server = createMockServer({
  supplierApiKey: KEY,
  behaviour,
  store,
  log: createLogger({
    level: "error",
    destination: new Writable({ write: (_c, _e, done) => done() }),
  }),
});

const ids: Record<string, string> = {};

const stockOf = async (label: string) =>
  (
    await owner
      .select()
      .from(productStock)
      .where(eq(productStock.productId, ids[label]!))
  )[0];

const syncJobs = async (label: string) =>
  (
    await owner.execute<{ n: number }>(
      sql`select count(*)::int as n from pgboss.job where name = 'search.sync' and data->>'productId' = ${ids[label]!}`,
    )
  ).rows[0]!.n;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv(
    "SUPPLIER_API_URL",
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  );
  vi.stubEnv("SUPPLIER_API_KEY", KEY);

  const now = new Date();
  // The slug is the supplier's external code at the stock API.
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: "supplier" as const,
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  // Its own category: another file may delete its categories at any time.
  const [category] = await owner
    .insert(schema.categories)
    .values({ path: `tk_${run}`, slug: `tk-${run}`, name: "Kat", depth: 1 })
    .returning({ id: schema.categories.id });
  const categoryId = category!.id;
  const add = async (
    label: string,
    supplierOrgId: string,
    status: "active" | "draft" = "active",
  ) => {
    const [row] = await owner
      .insert(products)
      .values({
        supplierOrgId,
        categoryId,
        sku: label,
        name: `Proizvod ${label}`,
        basePriceCents: 1000,
        vatRateBps: 2100,
        status,
      })
      .returning({ id: products.id });
    ids[label] = row!.id;
  };
  await add("A-OUT", supplierA);
  await add("A-LOW", supplierA);
  await add("A-MANY", supplierA);
  await add("A-DRAFT", supplierA, "draft");
  await add("D-1", supplierD);
  await add("S-1", supplierS);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const mine = Object.values(ids);
  await owner.delete(productStock).where(inArray(productStock.productId, mine));
  await owner.delete(products).where(inArray(products.id, mine));
  await owner.execute(
    sql`delete from categories where path = ${`tk_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await new Promise((resolve) => server.close(resolve));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

describe("processStockSync", () => {
  it("asks approved suppliers about their ACTIVE products and writes what each answered", async () => {
    expect(await sync()).toEqual({
      suppliers: 2, // A and D; the suspended S is not asked
      unanswered: 1, // D is down
      products: 4, // A's three active products and D-1; the draft is not asked
      badgesChanged: 3,
    });
    expect(await stockOf("A-OUT")).toMatchObject({
      status: "ok",
      availableQty: 0,
    });
    expect(await stockOf("A-LOW")).toMatchObject({
      status: "ok",
      availableQty: 3,
    });
    expect(await stockOf("A-MANY")).toMatchObject({
      status: "ok",
      availableQty: 100,
    });
    expect(await stockOf("A-DRAFT")).toBeUndefined();
    expect(await stockOf("S-1")).toBeUndefined();
  });

  it("a supplier whose API is down: its products are `unknown`, without a quantity, with the time of the try", async () => {
    const row = await stockOf("D-1");
    expect(row).toMatchObject({ status: "unknown", availableQty: null });
    expect(row!.fetchedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("a search sync is enqueued only for a product whose badge changed", async () => {
    // First run: A's three products went from "no row" (unknown) to out / low / in; D-1 stayed unknown.
    expect(await syncJobs("A-OUT")).toBe(1);
    expect(await syncJobs("A-LOW")).toBe(1);
    expect(await syncJobs("A-MANY")).toBe(1);
    expect(await syncJobs("D-1")).toBe(0);
  });

  it("a second run with the same stock changes no badge and enqueues nothing, but refreshes the time", async () => {
    const before = (await stockOf("A-LOW"))!.fetchedAt.getTime();
    await new Promise((r) => setTimeout(r, 5));
    expect((await sync()).badgesChanged).toBe(0);
    expect((await stockOf("A-LOW"))!.fetchedAt.getTime()).toBeGreaterThan(
      before,
    );
    expect(await syncJobs("A-LOW")).toBe(1);
  });

  it("stock sold at the supplier: 100 → 4 changes the badge (in → low), 4 → 3 does not", async () => {
    store.placeOrder(supplierA, `order-${run}-1`, [{ sku: "A-MANY", qty: 96 }]);
    expect((await sync()).badgesChanged).toBe(1);
    expect(await stockOf("A-MANY")).toMatchObject({ availableQty: 4 });
    expect(await syncJobs("A-MANY")).toBe(2);

    store.placeOrder(supplierA, `order-${run}-2`, [{ sku: "A-MANY", qty: 1 }]);
    expect((await sync()).badgesChanged).toBe(0);
    expect(await stockOf("A-MANY")).toMatchObject({ availableQty: 3 });
  });

  it("a wrong API key is no answer either: unknown", async () => {
    vi.stubEnv("SUPPLIER_API_KEY", "wrong-key");
    try {
      const result = await sync();
      expect(result.unanswered).toBe(2);
      expect(await stockOf("A-OUT")).toMatchObject({
        status: "unknown",
        availableQty: null,
      });
    } finally {
      vi.stubEnv("SUPPLIER_API_KEY", KEY);
    }
    await sync(); // back to known stock for the next test
    expect(await stockOf("A-OUT")).toMatchObject({
      status: "ok",
      availableQty: 0,
    });
  });

  it("the supplier's system goes down: every active product becomes unknown and its badge job is enqueued", async () => {
    behaviour[supplierA] = { mode: "down" };
    const jobsBefore = await syncJobs("A-LOW");
    const result = await sync();
    expect(result.unanswered).toBe(2);
    for (const label of ["A-OUT", "A-LOW", "A-MANY"]) {
      expect(await stockOf(label)).toMatchObject({
        status: "unknown",
        availableQty: null,
      });
    }
    expect(await syncJobs("A-LOW")).toBe(jobsBefore + 1);
    delete behaviour[supplierA];
  });
});
