/**
 * CSV import, first half (D6-B2a) against a real, migrated Postgres with RLS on and a real Garage: the domain service
 * (upload row + job, cancel, stuck-import recovery, reading), the validation job (`processCsvImport`, called the way
 * the worker calls it) and the upload handler. Nothing is mocked except the few places where a failure must be forced.
 *
 * A supplier may have ONE active import, so every test starts from none: afterEach removes the imports of this run.
 * Fixtures are committed as horeca_owner and removed in afterAll (rows, stored files and queued jobs).
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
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
import {
  CSV_STUCK_AFTER_MINUTES,
  MAX_CSV_BYTES,
} from "@/lib/schemas/csv-import";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  cancelCsvImport,
  createCsvImport,
  getCsvImport,
  listCsvImports,
  recoverStuckImports,
} from "@/server/domain/csv-imports";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import { handleCsvImportUpload } from "@/server/http/csv-import-upload";
import { processCsvImport } from "@/server/jobs/csv-import";
import { stopWebBoss } from "@/server/jobs/boss";
import { StorageError, storage } from "@/server/storage";
import { csvImportKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { csvImports, categories, categoryAttributes, orgProfiles, member } =
  schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_cA_${run}`;
const supplierB = `t_cB_${run}`;
const supplierS = `t_cS_${run}`; // suspended
const buyer = `t_cBuy_${run}`;
const platformOrg = `t_cPlat_${run}`;
const orgIds = [supplierA, supplierB, supplierS, buyer];
const userIds = {
  a: `t_cuA_${run}`,
  b: `t_cuB_${run}`,
  s: `t_cuS_${run}`,
  buyer: `t_cuBuy_${run}`,
};
const memberIdA = `t_cmA_${run}`;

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
const platformActor = actor(`u_${platformOrg}`, platformOrg, "platform");

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

let rootId: string; // not a leaf
let leafId: string;
let inactiveLeafId: string;

const importIds: string[] = [];

// ───────────────────────── files ─────────────────────────

const COLUMNS = [
  "sku",
  "name",
  "unit",
  "min_order_qty",
  "order_step",
  "base_price",
  "vat_rate_bps",
  "capacity_l",
  "doors",
  "door_type",
  "energy_class",
];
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
const row = (sku: string, over: Cells = {}) =>
  COLUMNS.map((c) => ({ ...GOOD, sku, ...over })[c] ?? "").join(";");
const csv = (rows: string[], columns = COLUMNS) =>
  Buffer.from([columns.join(";"), ...rows].join("\n"), "utf8");

const GOOD_FILE = csv([row("UC-1"), row("UC-2"), row("UC-3")]);

/** The demo file of seed-categories.md: 20 rows, the 8 rows 3, 5 … 17 are wrong. */
function badRowsFile(): Buffer {
  const rows = Array.from({ length: 20 }, (_, i) => row(`UC-${i + 2}`));
  rows[1] = row("UC-3", { base_price: "-12" });
  rows[3] = row("UC-5", { capacity_l: "veliki" });
  rows[5] = row("UC-7", { capacity_l: "9000" });
  rows[7] = row("UC-9", { door_type: "wood" });
  rows[9] = row("UC-11", { doors: "" });
  rows[11] = row("UC-2");
  rows[13] = row("UC-15", { energy_class: "a+++" });
  rows[15] = row("UC-17", { min_order_qty: "6", order_step: "4" });
  return csv(rows);
}

// ───────────────────────── helpers ─────────────────────────

/** Stores a file and records it as an import of `who` — what the upload handler does, without HTTP. */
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

const rowOf = async (id: string) =>
  (await owner.select().from(csvImports).where(eq(csvImports.id, id)))[0]!;

const validate = (importId: string, options = {}) =>
  processCsvImport({ importId, phase: "validate" }, options);

const setRow = (id: string, values: Partial<typeof csvImports.$inferInsert>) =>
  owner.update(csvImports).set(values).where(eq(csvImports.id, id));

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

async function jobsFor(importId: string): Promise<unknown[]> {
  const res = await owner.execute<{ data: unknown }>(
    sql`select data from pgboss.job where name = 'csv.import' and data->>'importId' = ${importId}`,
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
      id: `t_cmB_${run}`,
      organizationId: supplierB,
      userId: userIds.b,
      role: "owner",
      createdAt: now,
    },
    {
      id: `t_cmS_${run}`,
      organizationId: supplierS,
      userId: userIds.s,
      role: "owner",
      createdAt: now,
    },
  ]);
  await owner.transaction((tx) => seedSettings(tx)); // vat_rates_bps; idempotent

  const path = `tcsv_${run}`;
  const cat = async (
    parentId: string | null,
    label: string,
    depth: number,
    isActive = true,
  ) => {
    const [created] = await owner
      .insert(categories)
      .values({
        parentId,
        path: parentId ? `${path}.${label}` : path,
        slug: `${path}-${label}`,
        name: label,
        depth,
        isActive,
      })
      .returning({ id: categories.id });
    return created!.id;
  };
  rootId = await cat(null, "root", 1);
  leafId = await cat(rootId, "leaf", 2);
  inactiveLeafId = await cat(rootId, "dead", 2, false);

  const attr = (
    a: Partial<typeof categoryAttributes.$inferInsert> & { key: string },
  ) => ({
    categoryId: leafId,
    label: a.key,
    type: "number" as const,
    position: 0,
    ...a,
  });
  await owner.insert(categoryAttributes).values([
    attr({
      key: "capacity_l",
      unit: "l",
      required: true,
      minValue: "50",
      maxValue: "800",
    }),
    attr({ key: "doors", required: true, minValue: "1", maxValue: "4" }),
    attr({
      key: "door_type",
      type: "enum",
      options: [
        { value: "solid", label: "Puna" },
        { value: "glass", label: "Staklena" },
      ],
    }),
    attr({
      key: "energy_class",
      type: "enum",
      options: ["a", "b", "c", "d", "e", "f", "g"].map((v) => ({
        value: v,
        label: v,
      })),
    }),
  ]);
});

afterEach(async () => {
  await owner
    .delete(csvImports)
    .where(inArray(csvImports.supplierOrgId, orgIds));
  vi.restoreAllMocks();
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
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${`tcsv_${run}`}::ltree)`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${`tcsv_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tcsv_${run}`}::ltree`,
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

// ───────────────────────── createCsvImport ─────────────────────────

describe("createCsvImport", () => {
  it("records an `uploaded` import of the actor's own organization and enqueues its validation — with ids only", async () => {
    const id = randomUUID();
    importIds.push(id);
    const created = await as(ownerA, (tx) =>
      createCsvImport(tx, ownerA, {
        importId: id,
        categoryId: leafId,
        filename: " ponuda.csv ",
      }),
    );
    expect(created).toMatchObject({
      id,
      supplierOrgId: supplierA,
      categoryId: leafId,
      createdByUserId: userIds.a,
      fileKey: `imports/${id}.csv`,
      filename: "ponuda.csv",
      status: "uploaded",
      totalRows: 0,
      report: [],
    });
    expect(await jobsFor(id)).toEqual([{ importId: id, phase: "validate" }]);
  });

  it("a second active import is a 409 — and it is the database that says so; two suppliers do not block each other", async () => {
    const first = await startImport(GOOD_FILE, ownerA);
    const error = await failure(startImport(GOOD_FILE, ownerA));
    expect(error).toBeInstanceOf(Conflict);
    expect(reasonOf(error)).toBe("CSV_IMPORT_IN_PROGRESS");

    await startImport(GOOD_FILE, ownerB); // another supplier: no conflict

    await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, first));
    await startImport(GOOD_FILE, ownerA); // the first one is over, so a new one is fine
  });

  it("the category must be an active leaf: a category with children, an inactive one and an unknown one are 422", async () => {
    for (const categoryId of [rootId, inactiveLeafId, randomUUID()]) {
      const error = await failure(startImport(GOOD_FILE, ownerA, categoryId));
      expect(error, categoryId).toBeInstanceOf(Validation);
    }
    expect(
      await owner
        .select()
        .from(csvImports)
        .where(eq(csvImports.supplierOrgId, supplierA)),
    ).toHaveLength(0);
  });

  it("a suspended supplier gets a 409 with the reason; a buyer and the platform get NotFound", async () => {
    const error = await failure(startImport(GOOD_FILE, suspended));
    expect(error).toBeInstanceOf(Conflict);
    expect(reasonOf(error)).toBe("SUPPLIER_SUSPENDED");
    for (const who of [buyerActor, platformActor]) {
      expect(await failure(startImport(GOOD_FILE, who))).toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("a rolled-back transaction leaves neither the row nor the job", async () => {
    const id = randomUUID();
    importIds.push(id);
    await failure(
      as(ownerA, async (tx) => {
        await createCsvImport(tx, ownerA, {
          importId: id,
          categoryId: leafId,
          filename: "x.csv",
        });
        throw new Error("boom");
      }),
    );
    expect(
      await owner.select().from(csvImports).where(eq(csvImports.id, id)),
    ).toHaveLength(0);
    expect(await jobsFor(id)).toEqual([]);
  });

  it("rejects a bad input (not a UUID, an empty name) with 422", async () => {
    const bad = [
      { importId: "nope", categoryId: leafId, filename: "a.csv" },
      { importId: randomUUID(), categoryId: "nope", filename: "a.csv" },
      { importId: randomUUID(), categoryId: leafId, filename: "  " },
    ];
    for (const input of bad) {
      expect(
        await failure(as(ownerA, (tx) => createCsvImport(tx, ownerA, input))),
      ).toBeInstanceOf(Validation);
    }
  });
});

// ───────────────────────── cancelCsvImport ─────────────────────────

describe("cancelCsvImport", () => {
  it.each(["uploaded", "validating", "validated"] as const)(
    "cancels an import that is %s",
    async (status) => {
      const id = await startImport(GOOD_FILE);
      await setRow(id, { status });
      const cancelled = await as(ownerA, (tx) =>
        cancelCsvImport(tx, ownerA, id),
      );
      expect(cancelled.status).toBe("cancelled");
      expect(cancelled.finishedAt).not.toBeNull();
    },
  );

  it("cancelling twice is fine; a running or finished import cannot be cancelled (409)", async () => {
    const id = await startImport(GOOD_FILE);
    await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, id));
    expect(
      (await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, id))).status,
    ).toBe("cancelled");

    for (const status of ["importing", "completed", "failed"] as const) {
      const other = await startImport(GOOD_FILE);
      await setRow(other, { status });
      const error = await failure(
        as(ownerA, (tx) => cancelCsvImport(tx, ownerA, other)),
      );
      expect(error, status).toBeInstanceOf(Conflict);
      expect(reasonOf(error)).toBe("CSV_IMPORT_STATE_INVALID");
      expect((await rowOf(other)).status).toBe(status);
      await owner.delete(csvImports).where(eq(csvImports.id, other));
    }
  });

  it("another supplier's import, a malformed id, a buyer: NotFound; a suspended supplier: 409 (about its own company)", async () => {
    const id = await startImport(GOOD_FILE, ownerA);
    for (const [who, target] of [
      [ownerB, id],
      [ownerA, "not-a-uuid"],
      [buyerActor, id],
    ] as const) {
      expect(
        await failure(as(who, (tx) => cancelCsvImport(tx, who, target))),
      ).toBeInstanceOf(NotFound);
    }
    expect((await rowOf(id)).status).toBe("uploaded");

    const error = await failure(
      as(suspended, (tx) => cancelCsvImport(tx, suspended, id)),
    );
    expect(error).toBeInstanceOf(Conflict); // about ITS OWN company: it says nothing about whether the import exists
    expect(reasonOf(error)).toBe("SUPPLIER_SUSPENDED");
  });
});

// ───────────────────────── stuck imports ─────────────────────────

describe("stuck-import recovery", () => {
  it.each(["uploaded", "validating"] as const)(
    "a %s import older than 30 minutes is failed when the supplier lists imports",
    async (status) => {
      const id = await startImport(GOOD_FILE);
      await setRow(id, {
        status,
        createdAt: minutesAgo(CSV_STUCK_AFTER_MINUTES + 1),
      });

      const page = await as(ownerA, (tx) => listCsvImports(tx, ownerA));

      const item = page.items.find((i) => i.id === id)!;
      expect(item.status).toBe("failed");
      expect(item.errorMessage).toBe(
        "Uvoz nije završen u roku od 30 minuta i zaustavljen je.",
      );
      expect(item.finishedAt).not.toBeNull();
    },
  );

  it("... but not one that is 29 minutes old", async () => {
    const id = await startImport(GOOD_FILE);
    await setRow(id, { createdAt: minutesAgo(CSV_STUCK_AFTER_MINUTES - 1) });
    await as(ownerA, (tx) => recoverStuckImports(tx, ownerA));
    expect((await rowOf(id)).status).toBe("uploaded");
  });

  it("an `importing` import is measured from its last validation: old creation date + fresh validation is alive, stale validation is failed", async () => {
    const alive = await startImport(GOOD_FILE);
    await setRow(alive, {
      status: "importing",
      createdAt: minutesAgo(180), // uploaded three hours ago, confirmed just now
      validatedAt: minutesAgo(5),
    });
    expect(await as(ownerA, (tx) => recoverStuckImports(tx, ownerA))).toBe(0);
    expect((await rowOf(alive)).status).toBe("importing");

    await setRow(alive, {
      validatedAt: minutesAgo(CSV_STUCK_AFTER_MINUTES + 1),
    });
    expect(await as(ownerA, (tx) => recoverStuckImports(tx, ownerA))).toBe(1);
    expect((await rowOf(alive)).status).toBe("failed");
  });

  it("a `validated` import waits for the supplier, however old; finished imports are never touched", async () => {
    const waiting = await startImport(GOOD_FILE);
    await setRow(waiting, {
      status: "validated",
      createdAt: minutesAgo(60 * 24 * 3),
    });
    await as(ownerA, (tx) => recoverStuckImports(tx, ownerA));
    expect((await rowOf(waiting)).status).toBe("validated");

    await setRow(waiting, { status: "completed" });
    await as(ownerA, (tx) => recoverStuckImports(tx, ownerA));
    expect((await rowOf(waiting)).status).toBe("completed");
  });

  it("it works on the supplier's own imports only", async () => {
    const mine = await startImport(GOOD_FILE, ownerA);
    const theirs = await startImport(GOOD_FILE, ownerB);
    for (const id of [mine, theirs])
      await setRow(id, { createdAt: minutesAgo(60) });

    expect(await as(ownerA, (tx) => recoverStuckImports(tx, ownerA))).toBe(1);

    expect((await rowOf(mine)).status).toBe("failed");
    expect((await rowOf(theirs)).status).toBe("uploaded");
    expect(
      await as(buyerActor, (tx) => recoverStuckImports(tx, buyerActor)),
    ).toBe(0);
  });

  it("a stuck import does not keep the supplier from starting a new one", async () => {
    const stuck = await startImport(GOOD_FILE);
    await setRow(stuck, { status: "importing", validatedAt: minutesAgo(60) });

    const next = await startImport(GOOD_FILE); // would be a 409 without the recovery

    expect((await rowOf(stuck)).status).toBe("failed");
    expect((await rowOf(next)).status).toBe("uploaded");
  });

  it("opening one import also recovers it", async () => {
    const id = await startImport(GOOD_FILE);
    await setRow(id, { createdAt: minutesAgo(60) });
    expect(
      (await as(ownerA, (tx) => getCsvImport(tx, ownerA, id))).status,
    ).toBe("failed");
  });
});

// ───────────────────────── reading ─────────────────────────

describe("getCsvImport / listCsvImports", () => {
  it("a supplier reads its own imports, newest first; another supplier and a buyer see nothing of them", async () => {
    const first = await startImport(GOOD_FILE, ownerA);
    await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, first));
    const second = await startImport(GOOD_FILE, ownerA);
    await setRow(first, { createdAt: minutesAgo(10) });

    const page = await as(ownerA, (tx) => listCsvImports(tx, ownerA));
    expect(page.items.map((i) => i.id)).toEqual([second, first]);
    expect(page.total).toBe(2);

    expect(
      (await as(ownerB, (tx) => listCsvImports(tx, ownerB))).items,
    ).toEqual([]);
    expect(
      await failure(as(ownerB, (tx) => getCsvImport(tx, ownerB, first))),
    ).toBeInstanceOf(NotFound);
    expect(
      await failure(as(buyerActor, (tx) => listCsvImports(tx, buyerActor))),
    ).toBeInstanceOf(NotFound);
  });

  it("the platform may read every supplier's imports (support)", async () => {
    const a = await startImport(GOOD_FILE, ownerA);
    const b = await startImport(GOOD_FILE, ownerB);
    const page = await as(platformActor, (tx) =>
      listCsvImports(tx, platformActor, { pageSize: 100 }),
    );
    expect(page.items.map((i) => i.id)).toEqual(expect.arrayContaining([a, b]));
    expect(
      (await as(platformActor, (tx) => getCsvImport(tx, platformActor, a))).id,
    ).toBe(a);
  });

  it("pages", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const id = await startImport(GOOD_FILE);
      await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, id));
      await setRow(id, { createdAt: minutesAgo(30 - i) });
      ids.push(id);
    }
    const page2 = await as(ownerA, (tx) =>
      listCsvImports(tx, ownerA, { page: 2, pageSize: 2 }),
    );
    expect(page2).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page2.items.map((i) => i.id)).toEqual([ids[0]]); // the oldest
  });
});

// ───────────────────────── the validation job ─────────────────────────

describe("processCsvImport: validate", () => {
  it("reads the file and writes the report: counts, one line per problem, Montenegrin, status validated", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);

    const imported = await rowOf(id);
    expect(imported.status).toBe("validated");
    expect(imported.validatedAt).not.toBeNull();
    expect(imported).toMatchObject({
      totalRows: 20,
      validRows: 12,
      invalidRows: 8,
    });
    expect(imported.report.map((i) => [i.row, i.column])).toEqual([
      [3, "base_price"],
      [5, "capacity_l"],
      [7, "capacity_l"],
      [9, "door_type"],
      [11, "doors"],
      [13, "sku"],
      [15, "energy_class"],
      [17, "min_order_qty"],
    ]);
    expect(imported.report[1]!.message).toBe("capacity_l mora biti broj (l).");
    expect(imported.report[2]!.message).toBe(
      "capacity_l mora biti između 50 i 800.",
    );
    expect(imported.report[5]!.message).toBe(
      "Šifra (SKU) se ponavlja u fajlu (red 2).",
    );
    expect(imported.errorMessage).toBeNull();
  });

  it("a clean file: all rows valid, empty report", async () => {
    const id = await startImport(GOOD_FILE);
    await validate(id);
    expect(await rowOf(id)).toMatchObject({
      status: "validated",
      totalRows: 3,
      validRows: 3,
      invalidRows: 0,
      report: [],
    });
  });

  it("the whole way: the upload handler, then the job, then the supplier reads the result", async () => {
    const id = randomUUID();
    importIds.push(id);
    const response = await handleCsvImportUpload(
      csvRequest(badRowsFile()),
      ownerA,
      { newImportId: () => id },
    );
    expect(response.status).toBe(201);
    await validate(id);

    const read = await as(ownerA, (tx) => getCsvImport(tx, ownerA, id));
    expect(read).toMatchObject({
      status: "validated",
      totalRows: 20,
      validRows: 12,
      invalidRows: 8,
    });
  });

  it.each([
    [
      "a file that is not UTF-8",
      Buffer.from([...Buffer.from("sku;name\nA;"), 0xe8, 0x61]),
      "UTF-8",
    ],
    [
      "a header that does not fit the category",
      csv([row("A")], [...COLUMNS, "colour"]),
      "Kolona „colour“ ne postoji u šablonu ove kategorije.",
    ],
    [
      "a missing column",
      csv(
        [row("A")],
        COLUMNS.filter((c) => c !== "base_price"),
      ),
      "Nedostaje kolona „base_price“.",
    ],
    ["a header and no rows", csv([]), "Fajl nema nijedan red sa podacima."],
  ] as [string, Buffer, string][])(
    "%s ends the import as failed, with the reason, and the job ends normally",
    async (_label, bytes, message) => {
      const id = await startImport(bytes);
      await expect(validate(id)).resolves.toBeUndefined(); // no retry: it would fail the same way
      const failed = await rowOf(id);
      expect(failed.status).toBe("failed");
      expect(failed.errorMessage).toContain(message);
      expect(failed.finishedAt).not.toBeNull();
      expect(failed.totalRows).toBe(0);
    },
  );

  it("a file that has disappeared from the bucket ends the import as failed", async () => {
    const id = await startImport(GOOD_FILE);
    await storage.delete(csvImportKey(id));
    await validate(id);
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      errorMessage: "Fajl više nije dostupan. Otpremite ga ponovo.",
    });
  });

  it("a category that has become unusable since the upload ends the import as failed", async () => {
    const id = await startImport(GOOD_FILE);
    await owner
      .update(categories)
      .set({ isActive: false })
      .where(eq(categories.id, leafId));
    try {
      await validate(id);
    } finally {
      await owner
        .update(categories)
        .set({ isActive: true })
        .where(eq(categories.id, leafId));
    }
    expect((await rowOf(id)).status).toBe("failed");
    expect((await rowOf(id)).errorMessage).toContain(
      "Kategorija više nije dostupna",
    );
  });

  it("is idempotent: a second run over a validated import changes nothing", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);
    const before = await rowOf(id);
    await validate(id);
    expect(await rowOf(id)).toEqual(before);
  });

  it("a retry after a crash picks up an import that is still `validating`", async () => {
    const id = await startImport(GOOD_FILE);
    await setRow(id, { status: "validating" });
    await validate(id);
    expect((await rowOf(id)).status).toBe("validated");
  });

  it("an import cancelled before the job runs stays cancelled and is not even read", async () => {
    const id = await startImport(GOOD_FILE);
    await as(ownerA, (tx) => cancelCsvImport(tx, ownerA, id));
    const get = vi.spyOn(storage, "get");
    await validate(id);
    expect(get).not.toHaveBeenCalled();
    expect((await rowOf(id)).status).toBe("cancelled");
  });

  it("an import cancelled WHILE it is validated stays cancelled (the report is not written over the cancel)", async () => {
    const id = await startImport(GOOD_FILE);
    const realGet = storage.get;
    vi.spyOn(storage, "get").mockImplementation(async (...args) => {
      await setRow(id, { status: "cancelled" }); // the supplier pressed Cancel just now
      return realGet(...args);
    });
    await validate(id);
    expect(await rowOf(id)).toMatchObject({
      status: "cancelled",
      totalRows: 0,
      report: [],
    });
  });

  it("nobody acts for an uploader who has left the company: the row is left as it is", async () => {
    const id = await startImport(GOOD_FILE);
    await owner.delete(member).where(eq(member.id, memberIdA));
    try {
      await validate(id);
    } finally {
      await owner.insert(member).values({
        id: memberIdA,
        organizationId: supplierA,
        userId: userIds.a,
        role: "owner",
        createdAt: new Date(),
      });
    }
    expect((await rowOf(id)).status).toBe("uploaded");
  });

  it("a storage failure throws so pg-boss retries; the last attempt ends the import as failed (and still throws)", async () => {
    const id = await startImport(GOOD_FILE);
    const get = vi
      .spyOn(storage, "get")
      .mockRejectedValue(new StorageError("get", new Error("garage is down")));
    expect(await failure(validate(id))).toBeInstanceOf(StorageError);
    expect((await rowOf(id)).status).toBe("validating");

    expect(await failure(validate(id, { isLastAttempt: true }))).toBeInstanceOf(
      StorageError,
    );
    get.mockRestore();
    expect(await rowOf(id)).toMatchObject({
      status: "failed",
      errorMessage:
        "Obrada fajla nije uspjela. Pokušajte ponovo za nekoliko minuta.",
    });
  });

  it("an unknown import id ends quietly; the import phase is not built yet and must not look like a success", async () => {
    await expect(validate(randomUUID())).resolves.toBeUndefined();
    await expect(
      processCsvImport({ importId: randomUUID(), phase: "import" }),
    ).rejects.toThrow("not built yet");
  });
});

// ───────────────────────── the upload handler ─────────────────────────

function csvRequest(
  bytes: Buffer | null,
  opts: { name?: string; categoryId?: string | null } = {},
): Request {
  const form = new FormData();
  if (bytes) {
    form.set(
      "file",
      new File([new Uint8Array(bytes)], opts.name ?? "ponuda.csv", {
        type: "text/csv",
      }),
    );
  }
  const categoryId = opts.categoryId === undefined ? leafId : opts.categoryId;
  if (categoryId !== null) form.set("categoryId", categoryId);
  return new Request("http://localhost/api/csv-imports", {
    method: "POST",
    body: form,
  });
}

async function upload(request: Request, who: Actor = ownerA) {
  const id = randomUUID();
  importIds.push(id);
  const response = await handleCsvImportUpload(request, who, {
    newImportId: () => id,
  });
  return { id, response };
}

describe("handleCsvImportUpload", () => {
  it("stores the file, records the import, queues the job — and answers 201 with a cleaned file name", async () => {
    const { id, response } = await upload(
      csvRequest(GOOD_FILE, { name: "C:\\fakepath\\ponuda 2026.csv" }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id,
      status: "uploaded",
      filename: "ponuda 2026.csv",
    });

    const stored = await storage.get(csvImportKey(id));
    expect(stored?.contentType).toBe("text/csv");
    expect(stored?.size).toBe(GOOD_FILE.length);
    expect(await jobsFor(id)).toEqual([{ importId: id, phase: "validate" }]);
    expect((await rowOf(id)).createdByUserId).toBe(userIds.a);
  });

  it("refuses a file over 5 MB (413) and stores nothing", async () => {
    const { id, response } = await upload(
      csvRequest(Buffer.alloc(MAX_CSV_BYTES + 1, "a")),
    );
    expect(response.status).toBe(413);
    expect(await storage.head(csvImportKey(id))).toBeNull();
    expect(
      await owner.select().from(csvImports).where(eq(csvImports.id, id)),
    ).toHaveLength(0);
  });

  it("refuses a binary file — an .xlsx is a zip with NUL bytes (415)", async () => {
    const xlsx = Buffer.concat([
      Buffer.from("PK\x03\x04"),
      Buffer.from([0, 0, 0, 0]),
      randomBytes(200),
    ]);
    const { id, response } = await upload(
      csvRequest(xlsx, { name: "ponuda.xlsx" }),
    );
    expect(response.status).toBe(415);
    expect(await storage.head(csvImportKey(id))).toBeNull();
  });

  it("answers 422 for a body that is not multipart, a form without a file, and a missing or malformed category", async () => {
    const json = new Request("http://localhost/api/csv-imports", {
      method: "POST",
      body: JSON.stringify({ file: "no" }),
      headers: { "content-type": "application/json" },
    });
    expect((await upload(json)).response.status).toBe(422);
    expect((await upload(csvRequest(null))).response.status).toBe(422);
    expect((await upload(csvRequest(Buffer.alloc(0)))).response.status).toBe(
      422,
    );
    expect(
      (await upload(csvRequest(GOOD_FILE, { categoryId: null }))).response
        .status,
    ).toBe(422);
    const bad = await upload(csvRequest(GOOD_FILE, { categoryId: "nope" }));
    expect(bad.response.status).toBe(422);
    expect(await storage.head(csvImportKey(bad.id))).toBeNull();
  });

  it("a failed transaction deletes the file that was stored first (a second active import)", async () => {
    await startImport(GOOD_FILE);
    const id = randomUUID();
    importIds.push(id);
    const error = await failure(
      handleCsvImportUpload(csvRequest(GOOD_FILE), ownerA, {
        newImportId: () => id,
      }),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect(await storage.head(csvImportKey(id))).toBeNull();
  });

  it("a category that cannot take products: 422, and the stored file is gone again", async () => {
    const id = randomUUID();
    importIds.push(id);
    const error = await failure(
      handleCsvImportUpload(
        csvRequest(GOOD_FILE, { categoryId: rootId }),
        ownerA,
        { newImportId: () => id },
      ),
    );
    expect(error).toBeInstanceOf(Validation);
    expect(await storage.head(csvImportKey(id))).toBeNull();
  });

  it("stores the bytes BEFORE the row exists, and nothing goes to the storage inside the transaction", async () => {
    const id = randomUUID();
    importIds.push(id);
    const realPut = storage.put;
    let rowsWhenPutRuns = -1;
    let openTransactionsWhenPutRuns = -1;
    vi.spyOn(storage, "put").mockImplementation(async (...args) => {
      rowsWhenPutRuns = (
        await owner.select().from(csvImports).where(eq(csvImports.id, id))
      ).length;
      // pg_locks is visible to every role; an open transaction holds a "virtualxid" lock (see product-images.test.ts).
      const open = await owner.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
            where l.locktype = 'virtualxid' and a.usename = 'horeca_app'`,
      );
      openTransactionsWhenPutRuns = open.rows[0]!.n;
      return realPut(...args);
    });
    const response = await handleCsvImportUpload(
      csvRequest(GOOD_FILE),
      ownerA,
      { newImportId: () => id },
    );
    expect(response.status).toBe(201);
    expect(rowsWhenPutRuns).toBe(0);
    expect(openTransactionsWhenPutRuns).toBe(0);
  });

  it("when the storage fails there is no row and no job", async () => {
    const id = randomUUID();
    importIds.push(id);
    vi.spyOn(storage, "put").mockRejectedValue(
      new StorageError("put", new Error("garage is down")),
    );
    const error = await failure(
      handleCsvImportUpload(csvRequest(GOOD_FILE), ownerA, {
        newImportId: () => id,
      }),
    );
    expect(error).toBeInstanceOf(StorageError);
    expect(
      await owner.select().from(csvImports).where(eq(csvImports.id, id)),
    ).toHaveLength(0);
    expect(await jobsFor(id)).toEqual([]);
  });

  it("a buyer is refused before the body is read", async () => {
    let bodyRead = false;
    // highWaterMark 0: `pull` runs only when somebody actually reads (a default stream pulls once up front).
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          bodyRead = true;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("http://localhost/api/csv-imports", {
      method: "POST",
      body,
      headers: { "content-type": "multipart/form-data; boundary=x" },
      duplex: "half",
    } as RequestInit);
    expect(
      await failure(handleCsvImportUpload(request, buyerActor)),
    ).toBeInstanceOf(NotFound);
    expect(bodyRead).toBe(false);
  });
});
