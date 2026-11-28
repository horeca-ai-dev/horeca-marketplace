/**
 * The two CSV downloads (D6-B2c) against a real, migrated Postgres with RLS on and a real Garage: the template of a
 * category and the error export of an import. The handlers are called the way the routes call them; the imports are
 * made with the real domain service and the real validation / import jobs, so the export is read from a report the job
 * wrote and from a file that really is in the bucket.
 *
 * A supplier may have ONE active import, so every test starts from none: afterEach removes the imports and products of
 * this run. Fixtures are committed as horeca_owner and removed in afterAll.
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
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
import { CSV_FIXED_COLUMNS } from "@/lib/schemas/csv-import";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { confirmCsvImport, createCsvImport } from "@/server/domain/csv-imports";
import { Conflict, NotFound } from "@/server/domain/errors";
import {
  contentDisposition,
  handleCsvImportErrors,
  handleCsvTemplate,
} from "@/server/http/csv-download";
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
const supplierA = `t_xA_${run}`;
const supplierB = `t_xB_${run}`;
const buyer = `t_xBuy_${run}`;
const platformOrg = `t_xPlat_${run}`;
const orgIds = [supplierA, supplierB, buyer];
const userIds = {
  a: `t_xuA_${run}`,
  b: `t_xuB_${run}`,
  buyer: `t_xuBuy_${run}`,
};

const actor = (
  userId: string,
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId, orgId, orgType, role });
const ownerA = actor(userIds.a, supplierA, "supplier");
const ownerB = actor(userIds.b, supplierB, "supplier");
const buyerActor = actor(userIds.buyer, buyer, "buyer");
const platformActor = actor(`u_${platformOrg}`, platformOrg, "platform");

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

let rootId: string;
let leafId: string;
let inactiveLeafId: string;
let leafSlug: string;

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

/** The demo file of seed-categories.md: 20 rows, rows 3, 5 … 17 are wrong. */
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

async function startImport(
  bytes: Buffer,
  who: Actor = ownerA,
  filename = "ponuda.csv",
): Promise<string> {
  const id = randomUUID();
  importIds.push(id);
  await storage.put(csvImportKey(id), bytes, { contentType: "text/csv" });
  await as(who, (tx) =>
    createCsvImport(tx, who, { importId: id, categoryId: leafId, filename }),
  );
  return id;
}
const validate = (importId: string) =>
  processCsvImport({ importId, phase: "validate" });
const runImport = (importId: string) =>
  processCsvImport({ importId, phase: "import" });
const confirm = (id: string) =>
  as(ownerA, (tx) => confirmCsvImport(tx, ownerA, id));
const rowOf = async (id: string) =>
  (await owner.select().from(csvImports).where(eq(csvImports.id, id)))[0]!;

/** The body as bytes (Response.text() would silently drop the BOM) and as text with the BOM still in it. */
async function bodyOf(response: Response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  return { bytes, text: bytes.toString("utf8") };
}
const parsed = (text: string) =>
  parse(text, {
    bom: true,
    delimiter: ";",
    relax_column_count: true,
  }) as string[][];

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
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
      status: "approved" as const,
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
      id: `t_xmA_${run}`,
      organizationId: supplierA,
      userId: userIds.a,
      role: "owner",
      createdAt: now,
    },
    {
      id: `t_xmB_${run}`,
      organizationId: supplierB,
      userId: userIds.b,
      role: "owner",
      createdAt: now,
    },
  ]);
  await owner.transaction((tx) => seedSettings(tx)); // vat_rates_bps; idempotent

  const path = `tcx_${run}`;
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
      .returning({ id: categories.id, slug: categories.slug });
    return created!;
  };
  rootId = (await cat(null, "root", 1)).id;
  const leaf = await cat(rootId, "leaf", 2);
  leafId = leaf.id;
  leafSlug = leaf.slug;
  inactiveLeafId = (await cat(rootId, "dead", 2, false)).id;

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
  await owner.insert(categoryAttributes).values([
    // An attribute of the ROOT comes first in the template (ancestors first, then the category's own).
    attr(rootId, {
      key: "doors",
      required: true,
      minValue: "1",
      maxValue: "4",
      position: 0,
    }),
    attr(leafId, {
      key: "capacity_l",
      unit: "l",
      required: true,
      minValue: "50",
      maxValue: "800",
      position: 0,
    }),
    attr(leafId, {
      key: "door_type",
      type: "enum",
      position: 1,
      options: [
        { value: "solid", label: "Puna" },
        { value: "glass", label: "Staklena" },
      ],
    }),
    attr(leafId, {
      key: "energy_class",
      type: "enum",
      position: 2,
      options: ["a", "b", "c", "d", "e", "f", "g"].map((v) => ({
        value: v,
        label: v,
      })),
    }),
    attr(leafId, {
      key: "retired",
      type: "text",
      position: 3,
      isActive: false,
    }),
  ]);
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
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${`tcx_${run}`}::ltree)`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${`tcx_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`tcx_${run}`}::ltree`,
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

// ───────────────────────── contentDisposition ─────────────────────────

describe("contentDisposition", () => {
  it("is an attachment with an ASCII fallback and the UTF-8 form of the same name", () => {
    expect(contentDisposition("greske-ponuda.csv")).toBe(
      "attachment; filename=\"greske-ponuda.csv\"; filename*=UTF-8''greske-ponuda.csv",
    );
    const header = contentDisposition('Ponuda "Čaša" (1).csv');
    expect(header).toMatch(
      /^attachment; filename="[A-Za-z0-9._-]+"; filename\*=UTF-8''/,
    );
    expect(header).toContain("%C4%8C"); // Č
    expect(header).toContain("%28"); // (
    expect(header).not.toMatch(/[\r\n]/);
  });

  it("a name that is only symbols still gets a usable fallback", () => {
    expect(contentDisposition("čćšžđ")).toMatch(/filename="[A-Za-z0-9._-]+"/);
  });
});

// ───────────────────────── the template ─────────────────────────

describe("handleCsvTemplate", () => {
  it("is a header-only attachment: fixed columns, then the active attributes, ancestors first", async () => {
    const response = await handleCsvTemplate(ownerA, leafId);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toBe(
      `attachment; filename="sablon-${leafSlug}.csv"; filename*=UTF-8''sablon-${leafSlug}.csv`,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");

    const { bytes, text } = await bodyOf(response);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM
    expect(text).toBe(
      `﻿${[...CSV_FIXED_COLUMNS, "doors", "capacity_l", "door_type", "energy_class"].join(";")}\r\n`,
    );
    expect(text).not.toContain("retired"); // inactive
  });

  it("the whole way: the template with one row filled in passes the validation job", async () => {
    const { text } = await bodyOf(await handleCsvTemplate(ownerA, leafId));
    const [header] = parsed(text);
    const values: Cells = { ...GOOD, sku: "TPL-1" };
    const file = Buffer.from(
      `${text}${header!.map((c) => values[c] ?? "").join(";")}\r\n`,
      "utf8",
    );

    const id = await startImport(file);
    await validate(id);

    expect(await rowOf(id)).toMatchObject({
      status: "validated",
      totalRows: 1,
      validRows: 1,
      invalidRows: 0,
    });
  });

  it("a category with children, an inactive one, an unknown one and a malformed id are NotFound", async () => {
    for (const id of [rootId, inactiveLeafId, randomUUID(), "not-a-uuid"]) {
      expect(await failure(handleCsvTemplate(ownerA, id)), id).toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("a buyer and the platform are NotFound (it is for suppliers); any supplier may download it", async () => {
    for (const who of [buyerActor, platformActor]) {
      expect(await failure(handleCsvTemplate(who, leafId))).toBeInstanceOf(
        NotFound,
      );
    }
    expect((await handleCsvTemplate(ownerB, leafId)).status).toBe(200);
  });
});

// ───────────────────────── the error export ─────────────────────────

describe("handleCsvImportErrors", () => {
  it("the demo file with 8 wrong rows: exactly those 8 rows, with all their messages and their cells as written", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);

    const response = await handleCsvImportErrors(ownerA, id);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toContain(
      'filename="greske-ponuda.csv"',
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const { bytes, text } = await bodyOf(response);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);

    const rows = parsed(text);
    expect(rows[0]).toEqual(["row", "errors", ...COLUMNS]);
    expect(rows.slice(1).map((r) => r[0])).toEqual([
      "3",
      "5",
      "7",
      "9",
      "11",
      "13",
      "15",
      "17",
    ]);
    expect(rows[1]!.slice(0, 3)).toEqual([
      "3",
      "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale.",
      "UC-3",
    ]);
    expect(rows[1]![2 + COLUMNS.indexOf("base_price")]).toBe("'-12"); // neutralised
    expect(rows[8]![1]).toBe(
      "Minimalna količina mora biti višekratnik koraka narudžbe.",
    );
  });

  it("is complete even when the stored report was cut: 1,200 wrong rows give 1,200 rows, the report only 1,000 lines", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) =>
      row(`BAD-${i}`, { base_price: "x" }),
    );
    const id = await startImport(csv(rows));
    await validate(id);
    expect((await rowOf(id)).report).toHaveLength(1000);

    const { text } = await bodyOf(await handleCsvImportErrors(ownerA, id));

    expect(parsed(text)).toHaveLength(1201); // header + 1,200
  });

  it("a cell that would start a formula comes back as plain text", async () => {
    const id = await startImport(
      csv([
        row("F-1", {
          name: '"=HYPERLINK(""http://evil.example"",""x"")"',
          base_price: "x",
        }),
      ]),
    );
    await validate(id);

    const { text } = await bodyOf(await handleCsvImportErrors(ownerA, id));

    const [, line] = parsed(text);
    expect(line![2 + COLUMNS.indexOf("name")]).toBe(
      '\'=HYPERLINK("http://evil.example","x")',
    );
    for (const cell of line!) expect(/^[=+\-@\t\r]/.test(cell)).toBe(false);
  });

  it("the file name of the download follows the uploaded name, and is safe in a header", async () => {
    const id = await startImport(
      badRowsFile(),
      ownerA,
      'Ponuda "Čaša" 2026.csv',
    );
    await validate(id);

    const disposition = (await handleCsvImportErrors(ownerA, id)).headers.get(
      "content-disposition",
    )!;

    expect(disposition).toMatch(
      /^attachment; filename="[A-Za-z0-9._-]+"; filename\*=UTF-8''greske-/,
    );
    expect(disposition).toContain("%C4%8C"); // Č
    expect(disposition).not.toMatch(/[\r\n]/);
  });

  it("after the import: the rows that were valid but not imported (an archived product) are in the export too", async () => {
    await owner.insert(products).values({
      supplierOrgId: supplierA,
      categoryId: leafId,
      sku: "ARCH-1",
      name: "Stari",
      basePriceCents: 1000,
      vatRateBps: 2100,
      status: "archived",
      attributes: {
        capacity_l: 100,
        doors: 1,
        door_type: "solid",
        energy_class: "a",
      },
    });
    const id = await startImport(
      csv([row("OK-1"), row("ARCH-1"), row("BAD-1", { base_price: "x" })]),
    );
    await validate(id);
    await confirm(id);
    await runImport(id);
    expect(await rowOf(id)).toMatchObject({
      status: "completed",
      createdCount: 1,
      invalidRows: 2,
    });

    const { text } = await bodyOf(await handleCsvImportErrors(ownerA, id));

    const rows = parsed(text);
    expect(rows.slice(1).map((r) => [r[0], r[2]])).toEqual([
      ["3", "ARCH-1"],
      ["4", "BAD-1"],
    ]);
    expect(rows[1]![1]).toContain("arhiviran");
  });

  it("nothing to download: a clean file, a file that failed as a whole, and an import that was never validated are 409", async () => {
    const clean = await startImport(csv([row("A"), row("B")]));
    await validate(clean);
    const error = await failure(handleCsvImportErrors(ownerA, clean));
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("CSV_IMPORT_STATE_INVALID");
    await owner.delete(csvImports).where(eq(csvImports.id, clean));

    const brokenHeader = await startImport(
      csv([row("A")], [...COLUMNS, "colour"]),
    );
    await validate(brokenHeader);
    expect((await rowOf(brokenHeader)).status).toBe("failed");
    expect(
      await failure(handleCsvImportErrors(ownerA, brokenHeader)),
    ).toBeInstanceOf(Conflict);
    await owner.delete(csvImports).where(eq(csvImports.id, brokenHeader));

    const fresh = await startImport(badRowsFile());
    expect(await failure(handleCsvImportErrors(ownerA, fresh))).toBeInstanceOf(
      Conflict,
    ); // still `uploaded`
  });

  it("another supplier's import, a buyer and a malformed id are NotFound; the platform may read any (support)", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);
    for (const [who, target] of [
      [ownerB, id],
      [buyerActor, id],
      [ownerA, "not-a-uuid"],
      [ownerA, randomUUID()],
    ] as const) {
      expect(await failure(handleCsvImportErrors(who, target))).toBeInstanceOf(
        NotFound,
      );
    }
    expect((await handleCsvImportErrors(platformActor, id)).status).toBe(200);
  });

  it("a file that has disappeared from the bucket is NotFound", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);
    await storage.delete(csvImportKey(id));
    expect(await failure(handleCsvImportErrors(ownerA, id))).toBeInstanceOf(
      NotFound,
    );
  });

  it("a file that can no longer be read is a 409 with the reason", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);
    await storage.put(
      csvImportKey(id),
      Buffer.from([0x73, 0x6b, 0x75, 0x3b, 0xe8, 0x0a, 0x41, 0x3b, 0xe8]),
      {
        contentType: "text/csv",
      },
    );
    const error = await failure(handleCsvImportErrors(ownerA, id));
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).message).toContain("UTF-8");
  });

  it("reads the file from the bucket OUTSIDE the transaction (rule 11)", async () => {
    const id = await startImport(badRowsFile());
    await validate(id);
    const realGet = storage.get;
    let openTransactions = -1;
    vi.spyOn(storage, "get").mockImplementation(async (...args) => {
      // pg_locks is visible to every role; an open transaction holds a "virtualxid" lock.
      const open = await owner.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
            where l.locktype = 'virtualxid' and a.usename = 'horeca_app'`,
      );
      openTransactions = open.rows[0]!.n;
      return realGet(...args);
    });

    const response = await handleCsvImportErrors(ownerA, id);

    expect(response.status).toBe(200);
    expect(openTransactions).toBe(0);
  });
});
