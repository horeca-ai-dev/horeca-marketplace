/**
 * CSV import, second half (D6-B2b) against a real, migrated Postgres with RLS on and a real Garage: `confirmCsvImport`
 * and the `import` phase of the job (`processCsvImport`, called the way the worker calls it), which upserts the valid
 * rows through the product services in ONE transaction. The validation half is tested in csv-imports.test.ts.
 *
 * A supplier may have ONE active import, so every test starts from none: afterEach removes the products and imports of
 * this run. Fixtures are committed as horeca_owner and removed in afterAll (rows, stored files and queued jobs).
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  cancelCsvImport,
  confirmCsvImport,
  createCsvImport,
} from "@/server/domain/csv-imports";
import { Conflict, NotFound } from "@/server/domain/errors";
import * as productsModule from "@/server/domain/products";
import { createProduct, listProducts } from "@/server/domain/products";
import { handleCsvImportUpload } from "@/server/http/csv-import-upload";
import { stopWebBoss } from "@/server/jobs/boss";
import { processCsvImport } from "@/server/jobs/csv-import";
import { storage } from "@/server/storage";
import { csvImportKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  csvImports,
  categories,
  categoryAttributes,
  orgProfiles,
  member,
  products,
} = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_rA_${run}`;
const supplierB = `t_rB_${run}`;
const supplierS = `t_rS_${run}`; // suspended
const buyer = `t_rBuy_${run}`;
const orgIds = [supplierA, supplierB, supplierS, buyer];
const userIds = {
  a: `t_ruA_${run}`,
  b: `t_ruB_${run}`,
  s: `t_ruS_${run}`,
  buyer: `t_ruBuy_${run}`,
};
const memberIdA = `t_rmA_${run}`;

const actor = (
  userId: string,
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId, orgId, orgType, role });
const ownerA = actor(userIds.a, supplierA, "supplier");
const ownerB = actor(userIds.b, supplierB, "supplier");
const suspended = actor(userIds.s, supplierS, "supplier");
const buyerActor = actor(userIds.buyer, buyer, "buyer");

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

let rootId: string;
let leafId: string;
let otherLeafId: string;

const importIds: string[] = [];

// ───────────────────────── files ─────────────────────────

const COLUMNS = [
  "sku",
  "name",
  "unit",
  "base_price",
  "vat_rate_bps",
  "capacity_l",
  "doors",
  "door_type",
  "energy_class",
];
const WITH_STATUS = [...COLUMNS, "status"];
type Cells = Partial<Record<string, string>>;
const GOOD: Cells = {
  name: "Podpultni frižider",
  unit: "piece",
  base_price: "489,00",
  vat_rate_bps: "2100",
  capacity_l: "150",
  doors: "1",
  door_type: "solid",
  energy_class: "a",
};
const row = (sku: string, over: Cells = {}, columns = COLUMNS) =>
  columns.map((c) => ({ ...GOOD, sku, ...over })[c] ?? "").join(";");
const csv = (rows: string[], columns = COLUMNS) =>
  Buffer.from([columns.join(";"), ...rows].join("\n"), "utf8");

const THREE = csv([row("UC-1"), row("UC-2"), row("UC-3")]);

// ───────────────────────── helpers ─────────────────────────

async function startImport(
  bytes: Buffer,
  who: Actor = ownerA,
  categoryId = leafId,
): Promise<string> {
  const id = randomUUID();
  importIds.push(id);
  await storage.put(csvImportKey(id), bytes, { contentType: "text/csv" });
  await as(who, (tx) =>
    createCsvImport(tx, who, {
      importId: id,
      categoryId,
      filename: "ponuda.csv",
    }),
  );
  return id;
}

const validate = (importId: string) =>
  processCsvImport({ importId, phase: "validate" });
const runImport = (importId: string, options = {}) =>
  processCsvImport({ importId, phase: "import" }, options);
const confirm = (id: string, who: Actor = ownerA) =>
  as(who, (tx) => confirmCsvImport(tx, who, id));

/** Upload → validate → confirm: an import that is `importing`, waiting for its job. */
async function confirmedImport(bytes: Buffer, who: Actor = ownerA) {
  const id = await startImport(bytes, who);
  await validate(id);
  await confirm(id, who);
  return id;
}

const rowOf = async (id: string) =>
  (await owner.select().from(csvImports).where(eq(csvImports.id, id)))[0]!;
const setRow = (id: string, values: Partial<typeof csvImports.$inferInsert>) =>
  owner.update(csvImports).set(values).where(eq(csvImports.id, id));
const bySku = async (sku: string, orgId = supplierA) =>
  (
    await owner
      .select()
      .from(products)
      .where(and(eq(products.supplierOrgId, orgId), eq(products.sku, sku)))
  )[0];
const countProducts = async (orgId = supplierA) =>
  (await owner.select().from(products).where(eq(products.supplierOrgId, orgId)))
    .length;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

async function jobsFor(importId: string, phase: string): Promise<unknown[]> {
  const res = await owner.execute<{ data: unknown }>(
    sql`select data from pgboss.job where name = 'csv.import' and data->>'importId' = ${importId} and data->>'phase' = ${phase}`,
  );
  return res.rows.map((r) => r.data);
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}
const reasonOf = (error: unknown) => (error as Conflict).reason;

const COMPLETE_ATTRIBUTES = {
  capacity_l: 100,
  doors: 1,
  door_type: "solid",
  energy_class: "a",
};
/** A product made as the owner, in any status and category — for the states a test starts from. */
async function seedProduct(
  sku: string,
  over: Partial<typeof products.$inferInsert> = {},
) {
  const [created] = await owner
    .insert(products)
    .values({
      supplierOrgId: supplierA,
      categoryId: leafId,
      sku,
      name: "Postojeći",
      basePriceCents: 1000,
      vatRateBps: 2100,
      status: "draft",
      attributes: COMPLETE_ATTRIBUTES,
      ...over,
    })
    .returning();
  return created!;
}

// ───────────────────────── fixtures ─────────────────────────

beforeAll(async () => {
  const now = new Date();
  await owner.insert(schema.user).values(
    Object.values(userIds).map((id) => ({
      id,
      name: id,
      email: `${id}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  await owner.insert(member).values([
    {
      id: memberIdA,
      organizationId: supplierA,
      userId: userIds.a,
      role: "owner",
      createdAt: now,
    },
    {
      id: `t_rmB_${run}`,
      organizationId: supplierB,
      userId: userIds.b,
      role: "owner",
      createdAt: now,
    },
    {
      id: `t_rmS_${run}`,
      organizationId: supplierS,
      userId: userIds.s,
      role: "owner",
      createdAt: now,
    },
  ]);
  await owner.transaction((tx) => seedSettings(tx)); // vat_rates_bps; idempotent

  const path = `tcr_${run}`;
  const cat = async (parentId: string | null, label: string, depth: number) => {
    const [created] = await owner
      .insert(categories)
      .values({
        parentId,
        path: parentId ? `${path}.${label}` : path,
        slug: `${path}-${label}`,
        name: label,
        depth,
      })
      .returning({ id: categories.id });
    return created!.id;
  };
  rootId = await cat(null, "root", 1);
  leafId = await cat(rootId, "leaf", 2);
  otherLeafId = await cat(rootId, "other", 2);

  const attr = (
    categoryId: string,
    a: Partial<typeof categoryAttributes.$inferInsert> & { key: string },
  ) => ({
    categoryId,
    label: a.key,
    type: "number" as const,
    position: 0,
    ...a,
  });
  for (const categoryId of [leafId, otherLeafId]) {
    await owner.insert(categoryAttributes).values([
      attr(categoryId, {
        key: "capacity_l",
        unit: "l",
        required: true,
        minValue: "50",
        maxValue: "800",
      }),
      attr(categoryId, {
        key: "doors",
        required: true,
        minValue: "1",
        maxValue: "4",
      }),
      attr(categoryId, {
        key: "door_type",
        type: "enum",
        options: [
          { value: "solid", label: "Puna" },
          { value: "glass", label: "Staklena" },
        ],
      }),
      attr(categoryId, {
        key: "energy_class",
        type: "enum",
        options: ["a", "b", "c", "d", "e", "f", "g"].map((v) => ({
          value: v,
          label: v,
        })),
      }),
    ]);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  await owner.delete(products).where(inArray(products.supplierOrgId, orgIds));
  await owner
    .delete(csvImports)
    .where(inArray(csvImports.supplierOrgId, orgIds));
});

afterAll(async () => {
  if (importIds.length > 0) {
    await owner.execute(
      sql`delete from pgboss.job where name = 'csv.import' and data->>'importId' in (${sql.join(
        importIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
    for (const id of importIds) await storage.delete(csvImportKey(id));
  }
  await owner.execute(
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${`tcr_${run}`}::ltree)`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${`tcr_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tcr_${run}`}::ltree`,
  );
  await owner.delete(member).where(inArray(member.organizationId, orgIds));
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner
    .delete(schema.user)
    .where(inArray(schema.user.id, Object.values(userIds)));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

// ───────────────────────── confirmCsvImport ─────────────────────────

describe("confirmCsvImport", () => {
  it("moves a validated import to `importing`, restarts its 30-minute clock and enqueues the import phase", async () => {
    const id = await startImport(THREE);
    await validate(id);
    await setRow(id, { validatedAt: minutesAgo(60 * 24 * 2) }); // validated two days ago

    const confirmed = await confirm(id);

    expect(confirmed.status).toBe("importing");
    expect(Date.now() - confirmed.validatedAt!.getTime()).toBeLessThan(60_000);
    expect(await jobsFor(id, "import")).toEqual([
      { importId: id, phase: "import" },
    ]);
  });

  it.each([
    "uploaded",
    "validating",
    "importing",
    "completed",
    "failed",
    "cancelled",
  ] as const)(
    "an import that is %s cannot be confirmed (409)",
    async (status) => {
      const id = await startImport(THREE);
      await setRow(id, { status, validRows: 3, totalRows: 3 });
      const error = await failure(confirm(id));
      expect(error).toBeInstanceOf(Conflict);
      expect(reasonOf(error)).toBe("CSV_IMPORT_STATE_INVALID");
      expect((await rowOf(id)).status).toBe(status);
      expect(await jobsFor(id, "import")).toEqual([]);
    },
  );

  it("a validated import with no valid row has nothing to confirm (409)", async () => {
    const id = await startImport(csv([row("A", { base_price: "x" })]));
    await validate(id);
    expect(await rowOf(id)).toMatchObject({
      status: "validated",
      validRows: 0,
    });
    const error = await failure(confirm(id));
    expect(error).toBeInstanceOf(Conflict);
    expect((await rowOf(id)).status).toBe("validated");
  });

  it("a second confirmation is refused and enqueues nothing more; after a confirm, Cancel is refused; after a Cancel, confirm is", async () => {
    const id = await startImport(THREE);
    await validate(id);
    await confirm(id);
    expect(await failure(confirm(id))).toBeInstanceOf(Conflict);
    expect(await jobsFor(id, "import")).toHaveLength(1);
    expect(
      await failure(as(ownerA, (tx) => cancelCsvImport(tx, ownerA, id))),
    ).toBeInstanceOf(Conflict);

    await owner.delete(csvImports).where(eq(csvImports.id, id));
    const other = await startImport(THREE);
    await validate(other);
    await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, other));
    expect(await failure(confirm(other))).toBeInstanceOf(Conflict);
  });

  it("another supplier's import, a malformed id and a buyer: NotFound; a suspended supplier: 409 with the reason", async () => {
    const id = await startImport(THREE);
    await validate(id);
    for (const [who, target] of [
      [ownerB, id],
      [ownerA, "not-a-uuid"],
      [buyerActor, id],
    ] as const) {
      expect(await failure(confirm(target, who))).toBeInstanceOf(NotFound);
    }
    const error = await failure(confirm(id, suspended));
    expect(error).toBeInstanceOf(Conflict);
    expect(reasonOf(error)).toBe("SUPPLIER_SUSPENDED");
    expect((await rowOf(id)).status).toBe("validated");
  });

  it("a rolled-back transaction leaves the import validated and no job", async () => {
    const id = await startImport(THREE);
    await validate(id);
    await failure(
      as(ownerA, async (tx) => {
        await confirmCsvImport(tx, ownerA, id);
        throw new Error("boom");
      }),
    );
    expect((await rowOf(id)).status).toBe("validated");
    expect(await jobsFor(id, "import")).toEqual([]);
  });
});

// ───────────────────────── the import phase ─────────────────────────

describe("processCsvImport: import — creating and updating", () => {
  it("creates the products of the valid rows and completes the import", async () => {
    const id = await confirmedImport(THREE);
    await runImport(id);

    expect(await rowOf(id)).toMatchObject({
      status: "completed",
      totalRows: 3,
      validRows: 3,
      invalidRows: 0,
      createdCount: 3,
      updatedCount: 0,
      report: [],
      errorMessage: null,
    });
    expect((await rowOf(id)).finishedAt).not.toBeNull();
    expect(await bySku("UC-2")).toMatchObject({
      supplierOrgId: supplierA,
      categoryId: leafId,
      name: "Podpultni frižider",
      unit: "piece",
      basePriceCents: 48_900,
      vatRateBps: 2100,
      status: "draft",
      csvImportId: id,
      attributes: {
        capacity_l: 150,
        doors: 1,
        door_type: "solid",
        energy_class: "a",
      },
    });
  });

  it("a product made by the import is the same as the one the service makes from the same values", async () => {
    const viaService = await as(ownerA, (tx) =>
      createProduct(tx, ownerA, {
        sku: "PARITY-SERVICE",
        categoryId: leafId,
        name: "Podpultni frižider",
        unit: "piece",
        minOrderQty: 1,
        orderStep: 1,
        basePriceCents: 48_900,
        vatRateBps: 2100,
        attributes: {
          capacity_l: 150,
          doors: 1,
          door_type: "solid",
          energy_class: "a",
        },
      }),
    );
    const id = await confirmedImport(csv([row("PARITY-IMPORT")]));
    await runImport(id);
    const viaImport = (await bySku("PARITY-IMPORT"))!;

    const same = (p: typeof viaService) => ({
      categoryId: p.categoryId,
      name: p.name,
      description: p.description,
      brand: p.brand,
      gtin: p.gtin,
      mpn: p.mpn,
      unit: p.unit,
      minOrderQty: p.minOrderQty,
      orderStep: p.orderStep,
      basePriceCents: p.basePriceCents,
      vatRateBps: p.vatRateBps,
      status: p.status,
      attributes: p.attributes,
    });
    expect(same(viaImport)).toEqual(same(viaService));
  });

  it("imports only the valid rows: the demo file with 8 wrong rows gives 12 products and a report of 8 lines", async () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      row(`UC-${i + 2}`, {}, WITH_STATUS),
    );
    rows[1] = row("UC-3", { base_price: "-12" }, WITH_STATUS);
    rows[3] = row("UC-5", { capacity_l: "veliki" }, WITH_STATUS);
    rows[5] = row("UC-7", { capacity_l: "9000" }, WITH_STATUS);
    rows[7] = row("UC-9", { door_type: "wood" }, WITH_STATUS);
    rows[9] = row("UC-11", { doors: "" }, WITH_STATUS);
    rows[11] = row("UC-2", {}, WITH_STATUS);
    rows[13] = row("UC-15", { energy_class: "a+++" }, WITH_STATUS);
    rows[15] = row("UC-17", { vat_rate_bps: "1900" }, WITH_STATUS);
    const id = await confirmedImport(csv(rows, WITH_STATUS));
    await runImport(id);

    const done = await rowOf(id);
    expect(done).toMatchObject({
      status: "completed",
      totalRows: 20,
      validRows: 12,
      invalidRows: 8,
      createdCount: 12,
    });
    expect(done.report.map((i) => i.row)).toEqual([3, 5, 7, 9, 11, 13, 15, 17]);
    expect(await countProducts()).toBe(12);
    for (const sku of [
      "UC-3",
      "UC-5",
      "UC-7",
      "UC-9",
      "UC-11",
      "UC-15",
      "UC-17",
    ]) {
      expect(await bySku(sku), sku).toBeUndefined();
    }
    expect(await bySku("UC-2")).toBeDefined(); // the first of the two rows with that SKU
  });

  it("importing the same file again updates instead of creating, and the product points to the latest import", async () => {
    const first = await confirmedImport(THREE);
    await runImport(first);
    const before = (await bySku("UC-2"))!;

    const second = await confirmedImport(
      csv([
        row("UC-1"),
        row("UC-2", { name: "Izmijenjeno", base_price: "99,90" }),
        row("UC-3"),
      ]),
    );
    await runImport(second);

    expect(await rowOf(second)).toMatchObject({
      status: "completed",
      createdCount: 0,
      updatedCount: 3,
      validRows: 3,
    });
    expect(await countProducts()).toBe(3); // no duplicates
    const after = (await bySku("UC-2"))!;
    expect(after).toMatchObject({
      id: before.id,
      name: "Izmijenjeno",
      basePriceCents: 9_990,
      csvImportId: second,
    });
    expect((await bySku("UC-1"))!.csvImportId).toBe(second);
  });

  it("created and updated in one file are counted separately", async () => {
    await seedProduct("OLD-1");
    const id = await confirmedImport(
      csv([row("OLD-1"), row("NEW-1"), row("NEW-2")]),
    );
    await runImport(id);
    expect(await rowOf(id)).toMatchObject({
      createdCount: 2,
      updatedCount: 1,
      validRows: 3,
    });
  });
});

describe("processCsvImport: import — status", () => {
  it("an existing product KEEPS its status when the file names none (no status column, or an empty cell)", async () => {
    await seedProduct("LIVE-1", { status: "active" });
    const noColumn = await confirmedImport(csv([row("LIVE-1")]));
    await runImport(noColumn);
    expect((await bySku("LIVE-1"))!.status).toBe("active");

    const emptyCell = await confirmedImport(
      csv([row("LIVE-1", { status: "" }, WITH_STATUS)], WITH_STATUS),
    );
    await runImport(emptyCell);
    expect((await bySku("LIVE-1"))!.status).toBe("active");
  });

  it("a status the file names is applied: draft ⇄ active", async () => {
    await seedProduct("LIVE-1", { status: "active" });
    await seedProduct("DRAFT-1", { status: "draft" });
    const id = await confirmedImport(
      csv(
        [
          row("LIVE-1", { status: "draft" }, WITH_STATUS),
          row("DRAFT-1", { status: "ACTIVE" }, WITH_STATUS),
        ],
        WITH_STATUS,
      ),
    );
    await runImport(id);
    expect((await bySku("LIVE-1"))!.status).toBe("draft");
    expect((await bySku("DRAFT-1"))!.status).toBe("active");
  });

  it("the search index follows the import for free: every product it changes gets a search.sync job, a new draft none (D7-B1b)", async () => {
    const syncJobs = async (productId: string) =>
      (
        await owner.execute<{ n: number }>(
          sql`select count(*)::int as n from pgboss.job where name = 'search.sync' and data->>'productId' = ${productId}`,
        )
      ).rows[0]!.n;
    await seedProduct("LIVE-1", { status: "active" });
    await seedProduct("DRAFT-1", { status: "draft" });
    const id = await confirmedImport(
      csv(
        [
          row("LIVE-1", { name: "Novo ime" }, WITH_STATUS),
          row("DRAFT-1", { status: "active" }, WITH_STATUS),
          row("NEW-1", {}, WITH_STATUS),
        ],
        WITH_STATUS,
      ),
    );
    await runImport(id);

    // LIVE-1 updated (1 job); DRAFT-1 updated and activated (2 jobs, synced together); NEW-1 created as a draft (none).
    expect(await syncJobs((await bySku("LIVE-1"))!.id)).toBe(1);
    expect(await syncJobs((await bySku("DRAFT-1"))!.id)).toBe(2);
    expect(await syncJobs((await bySku("NEW-1"))!.id)).toBe(0);
  });

  it("a NEW product is a draft unless the row says active", async () => {
    const id = await confirmedImport(
      csv(
        [
          row("N-1", {}, WITH_STATUS),
          row("N-2", { status: "draft" }, WITH_STATUS),
          row("N-3", { status: "active" }, WITH_STATUS),
        ],
        WITH_STATUS,
      ),
    );
    await runImport(id);
    expect([
      (await bySku("N-1"))!.status,
      (await bySku("N-2"))!.status,
      (await bySku("N-3"))!.status,
    ]).toEqual(["draft", "draft", "active"]);
  });
});

describe("processCsvImport: import — what is not touched", () => {
  it("an ARCHIVED product is reported and left alone; the other rows are imported", async () => {
    await seedProduct("OLD-1", { status: "archived", name: "Stari naziv" });
    const id = await confirmedImport(
      csv([row("A"), row("OLD-1", { name: "Novi naziv" }), row("B")]),
    );
    await runImport(id);

    const done = await rowOf(id);
    expect(done).toMatchObject({
      status: "completed",
      createdCount: 2,
      updatedCount: 0,
      validRows: 2,
      invalidRows: 1,
      totalRows: 3,
    });
    expect(done.report).toEqual([
      {
        row: 3,
        column: "sku",
        message:
          "Proizvod sa ovom šifrom je arhiviran. Vratite ga iz arhive, pa ponovo uvezite fajl.",
      },
    ]);
    expect(await bySku("OLD-1")).toMatchObject({
      status: "archived",
      name: "Stari naziv",
    });
  });

  it("a product of ANOTHER category is reported and left alone", async () => {
    await seedProduct("ELSEWHERE", {
      categoryId: otherLeafId,
      name: "Druga kategorija",
    });
    const id = await confirmedImport(
      csv([row("ELSEWHERE", { name: "Prepisano" }), row("HERE")]),
    );
    await runImport(id);

    const done = await rowOf(id);
    expect(done).toMatchObject({
      createdCount: 1,
      updatedCount: 0,
      invalidRows: 1,
    });
    expect(done.report[0]).toMatchObject({ row: 2, column: "sku" });
    expect(done.report[0]!.message).toContain("u drugoj kategoriji");
    expect(await bySku("ELSEWHERE")).toMatchObject({
      categoryId: otherLeafId,
      name: "Druga kategorija",
    });
  });

  it("another supplier's product with the same SKU is not touched (SKUs are per supplier)", async () => {
    await seedProduct("SHARED", { supplierOrgId: supplierB, name: "Tuđi" });
    const id = await confirmedImport(csv([row("SHARED", { name: "Moj" })]));
    await runImport(id);
    expect(await rowOf(id)).toMatchObject({ createdCount: 1, updatedCount: 0 });
    expect((await bySku("SHARED", supplierB))!.name).toBe("Tuđi");
    expect((await bySku("SHARED", supplierA))!.name).toBe("Moj");
  });
});

describe("processCsvImport: import — the file is checked again", () => {
  it("rows that are no longer valid when the import runs are reported instead of imported", async () => {
    // Valid when the supplier looked at the report (doors 1…4) …
    const id = await startImport(
      csv([row("D-1", { doors: "1" }), row("D-2", { doors: "2" })]),
    );
    await validate(id);
    expect((await rowOf(id)).validRows).toBe(2);
    await confirm(id);
    // … but the category changed in between: at most 1 door.
    await owner
      .update(categoryAttributes)
      .set({ maxValue: "1" })
      .where(
        and(
          eq(categoryAttributes.categoryId, leafId),
          eq(categoryAttributes.key, "doors"),
        ),
      );
    try {
      await runImport(id);
    } finally {
      await owner
        .update(categoryAttributes)
        .set({ maxValue: "4" })
        .where(
          and(
            eq(categoryAttributes.categoryId, leafId),
            eq(categoryAttributes.key, "doors"),
          ),
        );
    }

    const done = await rowOf(id);
    expect(done).toMatchObject({
      status: "completed",
      createdCount: 1,
      validRows: 1,
      invalidRows: 1,
    });
    expect(done.report).toEqual([
      { row: 3, column: "doors", message: "doors mora biti između 1 i 1." },
    ]);
    expect(await bySku("D-1")).toBeDefined();
    expect(await bySku("D-2")).toBeUndefined();
  });

  it("a category that cannot take products any more fails the import and creates nothing", async () => {
    const id = await confirmedImport(THREE);
    await owner
      .update(categories)
      .set({ isActive: false })
      .where(eq(categories.id, leafId));
    try {
      await runImport(id);
    } finally {
      await owner
        .update(categories)
        .set({ isActive: true })
        .where(eq(categories.id, leafId));
    }
    expect(await rowOf(id)).toMatchObject({ status: "failed" });
    expect((await rowOf(id)).errorMessage).toContain(
      "Kategorija više nije dostupna",
    );
    expect(await countProducts()).toBe(0);
  });

  it("a supplier suspended since the confirmation fails the import and creates nothing", async () => {
    const id = await confirmedImport(THREE);
    await owner
      .update(orgProfiles)
      .set({ status: "suspended" })
      .where(eq(orgProfiles.organizationId, supplierA));
    try {
      await runImport(id);
    } finally {
      await owner
        .update(orgProfiles)
        .set({ status: "approved" })
        .where(eq(orgProfiles.organizationId, supplierA));
    }
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      errorMessage: "Vaša firma je suspendovana, pa uvoz nije moguć.",
    });
    expect(await countProducts()).toBe(0);
  });

  it("a file that has disappeared fails the import", async () => {
    const id = await confirmedImport(THREE);
    await storage.delete(csvImportKey(id));
    await runImport(id);
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      errorMessage: "Fajl više nije dostupan. Otpremite ga ponovo.",
    });
  });
});

describe("processCsvImport: import — all or nothing, and safe to repeat", () => {
  /** createProduct fails with an unexpected error for ONE SKU (every other call is real) — in every attempt. */
  function failOnSku(sku: string) {
    const real = productsModule.createProduct;
    return vi
      .spyOn(productsModule, "createProduct")
      .mockImplementation(async (...args) => {
        if (args[2].sku === sku) throw new Error("boom");
        return real(...args);
      });
  }

  it("an unexpected error at row 3 rolls back rows 1 and 2; the job is retried; the last attempt fails the import", async () => {
    const id = await confirmedImport(
      csv([row("R-1"), row("R-2"), row("R-3"), row("R-4")]),
    );
    failOnSku("R-3");

    expect(await failure(runImport(id))).toEqual(new Error("boom"));
    expect(await countProducts()).toBe(0); // rows 1 and 2 are gone again
    expect((await rowOf(id)).status).toBe("importing"); // still waiting for the retry

    expect(await failure(runImport(id, { isLastAttempt: true }))).toEqual(
      new Error("boom"),
    );
    expect(await countProducts()).toBe(0);
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      errorMessage:
        "Obrada fajla nije uspjela. Pokušajte ponovo za nekoliko minuta.",
    });
  });

  it("a retry after such a failure starts from the file and imports everything once", async () => {
    const id = await confirmedImport(csv([row("R-1"), row("R-2"), row("R-3")]));
    const spy = failOnSku("R-2");
    await failure(runImport(id));
    spy.mockRestore();

    await runImport(id);
    expect(await rowOf(id)).toMatchObject({
      status: "completed",
      createdCount: 3,
      updatedCount: 0,
    });
    expect(await countProducts()).toBe(3);
  });

  it("an import recovered as stuck while it runs keeps NOTHING: the whole transaction is rolled back", async () => {
    const id = await confirmedImport(csv([row("S-1"), row("S-2"), row("S-3")]));
    // Whilst the second row is being created, the 30-minute recovery marks the import failed (another connection).
    const real = productsModule.createProduct;
    let calls = 0;
    vi.spyOn(productsModule, "createProduct").mockImplementation(
      async (...args) => {
        calls += 1;
        if (calls === 2)
          await setRow(id, { status: "failed", errorMessage: "recovered" });
        return real(...args);
      },
    );

    await expect(runImport(id)).resolves.toBeUndefined(); // the job ends normally: a retry would change nothing
    expect(await countProducts()).toBe(0);
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      errorMessage: "recovered",
      createdCount: 0,
    });
  });

  it("running the phase again over a completed import does nothing", async () => {
    const id = await confirmedImport(THREE);
    await runImport(id);
    const before = await rowOf(id);
    const ids = (await owner.select({ id: products.id }).from(products))
      .map((p) => p.id)
      .sort();

    await runImport(id);

    expect(await rowOf(id)).toEqual(before);
    expect(
      (await owner.select({ id: products.id }).from(products))
        .map((p) => p.id)
        .sort(),
    ).toEqual(ids);
  });

  it.each(["uploaded", "validated", "cancelled", "failed"] as const)(
    "an import that is %s is not imported, even if its phase is delivered",
    async (status) => {
      const id = await startImport(THREE);
      await setRow(id, { status });
      await runImport(id);
      expect(await countProducts()).toBe(0);
      expect((await rowOf(id)).status).toBe(status);
    },
  );

  it("nobody acts for an uploader who has left the company: nothing is imported, the row is left for the recovery", async () => {
    const id = await confirmedImport(THREE);
    await owner.delete(member).where(eq(member.id, memberIdA));
    try {
      await runImport(id);
    } finally {
      await owner.insert(member).values({
        id: memberIdA,
        organizationId: supplierA,
        userId: userIds.a,
        role: "owner",
        createdAt: new Date(),
      });
    }
    expect(await countProducts()).toBe(0);
    expect((await rowOf(id)).status).toBe("importing");
  });

  it("an unknown import id ends quietly", async () => {
    await expect(runImport(randomUUID())).resolves.toBeUndefined();
  });
});

// ───────────────────────── the whole way ─────────────────────────

describe("the whole way", () => {
  it("upload route → validation → confirm → import: the supplier then finds the products in its list", async () => {
    const form = new FormData();
    form.set(
      "file",
      new File([new Uint8Array(THREE)], "ponuda.csv", { type: "text/csv" }),
    );
    form.set("categoryId", leafId);
    const id = randomUUID();
    importIds.push(id);
    const response = await handleCsvImportUpload(
      new Request("http://localhost/api/csv-imports", {
        method: "POST",
        body: form,
      }),
      ownerA,
      { newImportId: () => id },
    );
    expect(response.status).toBe(201);

    await validate(id);
    await confirm(id);
    await runImport(id);

    const page = await as(ownerA, (tx) =>
      listProducts(tx, ownerA, { pageSize: 100 }),
    );
    expect(page.items.map((p) => p.sku).sort()).toEqual([
      "UC-1",
      "UC-2",
      "UC-3",
    ]);
    expect(await rowOf(id)).toMatchObject({
      status: "completed",
      createdCount: 3,
    });
    // and another supplier sees none of it
    expect((await as(ownerB, (tx) => listProducts(tx, ownerB, {}))).total).toBe(
      0,
    );
  });

  it("a larger file goes through: 150 rows, all created", async () => {
    const rows = Array.from({ length: 150 }, (_, i) => row(`BIG-${i}`));
    const id = await confirmedImport(csv(rows));
    await runImport(id);
    expect(await rowOf(id)).toMatchObject({
      status: "completed",
      createdCount: 150,
      validRows: 150,
    });
    expect(await countProducts()).toBe(150);
  }, 120_000);
});
