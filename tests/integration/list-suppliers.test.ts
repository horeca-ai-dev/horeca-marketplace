/**
 * D16-A0 — the admin's supplier list (`listSuppliers`, matrix: supplier.list), against a real Postgres with RLS on and
 * the app login: suppliers only, in every status, by legal name, paged; the platform only.
 */
import { randomBytes, randomInt } from "node:crypto";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { NotFound, Validation } from "@/server/domain/errors";
import { listSuppliers } from "@/server/domain/suppliers";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { orgProfiles, organization } = schema;

const run = randomBytes(4).toString("hex");
const buyer = `t_lsB_${run}`;
const alfa = `t_lsAlfa_${run}`;
const beta = `t_lsBeta_${run}`;
const gama = `t_lsGama_${run}`;
const suppliers = [alfa, beta, gama];
const orgIds = [buyer, ...suppliers];
// Inserted out of order: the list must sort by legal name itself.
const NAMES: Record<string, string> = {
  [gama]: `Lista ${run} Gama`,
  [buyer]: `Lista ${run} Hotel`,
  [alfa]: `Lista ${run} Alfa`,
  [beta]: `Lista ${run} Beta`,
};
const STATUS: Record<string, "approved" | "suspended"> = {
  [buyer]: "approved",
  [alfa]: "approved",
  [beta]: "suspended",
  [gama]: "approved",
};
const TAX_IDS = Object.fromEntries(
  orgIds.map((org) => [org, String(randomInt(10_000_000, 99_999_999))]),
);

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const platform = actor(`t_lsP_${run}`, "platform", "member");
const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

/** Every supplier in the database, as the platform sees them (other test files' suppliers included). */
async function all() {
  const page = await as(platform, (tx) =>
    listSuppliers(tx, platform, { pageSize: 100 }),
  );
  // The shared test database never holds more than a page of suppliers; if it does, this file must page.
  expect(page.total).toBeLessThanOrEqual(100);
  return page;
}

beforeAll(async () => {
  const now = new Date();
  await owner.insert(organization).values(
    Object.keys(NAMES).map((org) => ({
      id: org,
      name: org,
      slug: org,
      createdAt: now,
    })),
  );
  await owner.insert(orgProfiles).values(
    Object.keys(NAMES).map((org) => ({
      organizationId: org,
      type: org === buyer ? ("buyer" as const) : ("supplier" as const),
      status: STATUS[org]!,
      legalName: NAMES[org]!,
      taxId: TAX_IDS[org]!,
      addressLine: "Ulica 1",
      city: org === alfa ? "Bar" : "Podgorica",
      postalCode: "81000",
      contactEmail: `${org.toLowerCase()}@example.test`,
    })),
  );
});

afterAll(async () => {
  try {
    await owner
      .delete(orgProfiles)
      .where(inArray(orgProfiles.organizationId, orgIds));
    await owner.delete(organization).where(inArray(organization.id, orgIds));
  } finally {
    await ownerPool.end();
    await closeDb();
  }
});

describe("listSuppliers", () => {
  it("answers a supplier's company data, and nothing else", async () => {
    const page = await all();
    const row = page.items.find((r) => r.supplierId === alfa)!;
    expect(row).toEqual({
      supplierId: alfa,
      legalName: NAMES[alfa],
      taxId: TAX_IDS[alfa],
      city: "Bar",
      contactEmail: `${alfa.toLowerCase()}@example.test`,
      status: "approved",
      createdAt: expect.any(String) as string,
    });
    expect(new Date(row.createdAt).toISOString()).toBe(row.createdAt);
  });

  it("lists suppliers in every status, by legal name, and no buyer", async () => {
    const page = await all();
    const ours = page.items.filter((r) => orgIds.includes(r.supplierId));
    expect(ours.map((r) => r.supplierId)).toEqual([alfa, beta, gama]);
    expect(ours.map((r) => r.status)).toEqual([
      "approved",
      "suspended",
      "approved",
    ]);
    expect(page.total).toBe(page.items.length);
  });

  it("pages: the pages follow each other without a gap or a repeat, the total counts all suppliers", async () => {
    const whole = await all();
    const first = await as(platform, (tx) =>
      listSuppliers(tx, platform, { page: 1, pageSize: 2 }),
    );
    const second = await as(platform, (tx) =>
      listSuppliers(tx, platform, { page: 2, pageSize: 2 }),
    );
    expect(first).toMatchObject({ page: 1, pageSize: 2, total: whole.total });
    expect(first.items).toHaveLength(2);
    expect([...first.items, ...second.items]).toEqual(whole.items.slice(0, 4));
  });

  it("a page past the end is empty, with the same total", async () => {
    const whole = await all();
    const page = await as(platform, (tx) =>
      listSuppliers(tx, platform, { page: 1000, pageSize: 100 }),
    );
    expect(page.items).toEqual([]);
    expect(page.total).toBe(whole.total);
  });

  it("is for the platform only: a buyer or a supplier → not found", async () => {
    for (const a of [
      actor(buyer, "buyer"),
      actor(alfa, "supplier"),
      actor(alfa, "supplier", "member"),
    ]) {
      await expect(as(a, (tx) => listSuppliers(tx, a))).rejects.toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("rejects an unknown key or a page size over 100", async () => {
    for (const raw of [
      { pageSize: 101 },
      { page: 0 },
      { status: "approved" },
    ]) {
      await expect(
        as(platform, (tx) => listSuppliers(tx, platform, raw as never)),
      ).rejects.toBeInstanceOf(Validation);
    }
  });
});
