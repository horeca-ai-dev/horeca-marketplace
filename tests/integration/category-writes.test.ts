/**
 * The admin's category writes (D14-A3) against a real, migrated Postgres with RLS on: create / rename / deactivate /
 * reactivate, what they do to products below them (`assertActiveLeafCategory`, `updateProduct`), the audit rows, the
 * `search.sync` jobs, the authorization matrix, and the lock that keeps products on leaves.
 *
 * Every category is created through `createCategory` under this file's own root (name with suffix `run`), so no
 * test depends on — or changes — the seed catalogue or another file's tree.
 */
import { randomBytes, randomInt } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import type {
  CreateProductInput,
  UpdateProductInput,
} from "@/lib/schemas/product";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  createCategory,
  deactivateCategory,
  listCategoryTree,
  listLeafCategories,
  reactivateCategory,
  renameCategory,
} from "@/server/domain/categories";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import { getProductDetail } from "@/server/domain/product-detail";
import {
  createProduct,
  setProductStatus,
  updateProduct,
} from "@/server/domain/products";
import { ACTORS, outcomeOf } from "@/server/domain/testing/authz-harness";
import { stopWebBoss } from "@/server/jobs/boss";
import { pgError } from "./helpers";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { categories, products, orgProfiles, auditLog } = schema;

const run = randomBytes(4).toString("hex");
const supplierOrg = `t_cw_s_${run}`;
const buyerOrg = `t_cw_b_${run}`;
const orgIds = [supplierOrg, buyerOrg];
const platform: Actor = {
  userId: `u_cw_p_${run}`,
  orgId: `t_cw_p_${run}`,
  orgType: "platform",
  role: "member",
};
const supplier: Actor = {
  userId: `u_cw_s_${run}`,
  orgId: supplierOrg,
  orgType: "supplier",
  role: "owner",
};
const buyer: Actor = {
  userId: `u_cw_b_${run}`,
  orgId: buyerOrg,
  orgType: "buyer",
  role: "member",
};

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const admin = <T>(fn: (tx: Tx) => Promise<T>) => as(platform, fn);

let n = 0;
const unique = (label: string) => `${label}-${run}-${(n += 1)}`;

/** The error a promise rejects with (fails the test if it resolves). */
async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

async function conflict(promise: Promise<unknown>): Promise<Conflict> {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(Conflict);
  return error as Conflict;
}

async function validation(promise: Promise<unknown>): Promise<Validation> {
  const error = await failure(promise);
  expect(error).toBeInstanceOf(Validation);
  return error as Validation;
}

const create = (parentId: string | null, name: string) =>
  admin((tx) => createCategory(tx, platform, { parentId, name }));

const dbCategory = async (id: string) =>
  (
    await owner
      .select({
        path: sql<string>`${categories.path}::text`,
        slug: categories.slug,
        name: categories.name,
        isActive: categories.isActive,
      })
      .from(categories)
      .where(eq(categories.id, id))
  )[0]!;

const childrenOf = async (id: string) =>
  owner
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.parentId, id));

async function syncJobs(categoryId: string): Promise<number> {
  const res = await owner.execute<{ n: number }>(
    sql`select count(*)::int as n from pgboss.job where name = 'search.sync' and data->>'categoryId' = ${categoryId}`,
  );
  return res.rows[0]!.n;
}

async function auditOf(categoryId: string) {
  return owner
    .select({
      action: auditLog.action,
      before: auditLog.before,
      after: auditLog.after,
      actorOrgId: auditLog.actorOrgId,
    })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "category"),
        eq(auditLog.entityId, categoryId),
      ),
    )
    .orderBy(auditLog.createdAt);
}

const editableInput = (
  categoryId: string,
  over: Partial<UpdateProductInput> = {},
): UpdateProductInput => ({
  categoryId,
  name: "Testni proizvod",
  unit: "piece",
  minOrderQty: 1,
  orderStep: 1,
  basePriceCents: 1000,
  vatRateBps: 2100,
  attributes: {},
  ...over,
});
const productInput = (categoryId: string): CreateProductInput => ({
  sku: unique("CW"),
  ...editableInput(categoryId),
});

/** A product inserted as the owner (any status), for the states a test starts from. */
async function seedProduct(
  categoryId: string,
  status: "draft" | "active" | "archived",
) {
  const [row] = await owner
    .insert(products)
    .values({
      supplierOrgId: supplierOrg,
      categoryId,
      sku: unique("FIX"),
      name: "Fixture",
      basePriceCents: 1000,
      vatRateBps: 2100,
      attributes: {},
      status,
    })
    .returning({ id: products.id });
  return row!.id;
}

let rootId: string;
/** Every root this file made (cleaned up in afterAll with everything below it). */
const roots: string[] = [];

beforeAll(async () => {
  const now = new Date();
  await owner.insert(schema.user).values({
    id: platform.userId,
    name: platform.userId,
    email: `${platform.userId.toLowerCase()}@example.test`,
  });
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id === buyerOrg ? ("buyer" as const) : ("supplier" as const),
      status: "approved" as const,
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  await owner.transaction((tx) => seedSettings(tx)); // vat_rates_bps; idempotent
  rootId = (await create(null, `Testni korijen ${run}`)).id;
  roots.push(rootId);
});

afterAll(async () => {
  try {
    const ids = sql.join(
      roots.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const tree = sql`(select c.id from categories c join categories r on c.path <@ r.path where r.id in (${ids}))`;
    await owner.execute(
      sql`delete from pgboss.job where name = 'search.sync' and (data->>'categoryId')::uuid in ${tree}`,
    );
    await owner
      .delete(auditLog)
      .where(eq(auditLog.actorUserId, platform.userId));
    await owner.delete(products).where(eq(products.supplierOrgId, supplierOrg));
    // Deepest first (the parent foreign key).
    for (const depth of [3, 2, 1]) {
      await owner.execute(
        sql`delete from categories where depth = ${depth} and id in ${tree}`,
      );
    }
    await owner
      .delete(orgProfiles)
      .where(inArray(orgProfiles.organizationId, orgIds));
    await owner
      .delete(schema.organization)
      .where(inArray(schema.organization.id, orgIds));
    await owner.delete(schema.user).where(eq(schema.user.id, platform.userId));
  } finally {
    await ownerPool.end();
    await stopWebBoss(); // the writes enqueue search syncs
    await closeDb();
  }
});

// ───────────────────────── createCategory ─────────────────────────

describe("createCategory", () => {
  it("makes the path and slug from the name, puts each new sibling last and audits it", async () => {
    const root = await dbCategory(rootId);
    expect(root.path).toBe(`testni_korijen_${run}`);
    expect(root.slug).toBe(root.path);

    const group = await create(rootId, "Šporeti i ploče");
    const second = await create(rootId, "Čaše");
    expect(group).toMatchObject({
      parentId: rootId,
      depth: 2,
      position: 0,
      isActive: true,
    });
    expect(second.position).toBe(1);
    expect(await dbCategory(group.id)).toMatchObject({
      path: `${root.path}.sporeti_i_ploce`,
      slug: `${root.path}-sporeti_i_ploce`,
      name: "Šporeti i ploče",
    });

    const leaf = await create(group.id, "Indukcione ploče");
    expect(leaf.depth).toBe(3);
    expect(await auditOf(leaf.id)).toEqual([
      {
        action: "category.create",
        before: null,
        after: {
          parentId: group.id,
          name: "Indukcione ploče",
          slug: leaf.slug,
        },
        actorOrgId: platform.orgId,
      },
    ]);
    // Nothing to re-index: a new category has no products.
    expect(await syncJobs(leaf.id)).toBe(0);
  });

  it("refuses a fourth level on parentId", async () => {
    const a = await create(rootId, unique("Nivo dva"));
    const b = await create(a.id, "Nivo tri");
    const error = await validation(create(b.id, "Nivo četiri"));
    expect(Object.keys(error.fieldErrors ?? {})).toEqual(["parentId"]);
    expect(await childrenOf(b.id)).toEqual([]);
  });

  it("refuses a sub-category under a category with products — draft and archived ones count too", async () => {
    for (const status of ["draft", "archived", "active"] as const) {
      const leaf = await create(rootId, unique(`List ${status}`));
      await seedProduct(leaf.id, status);
      const error = await conflict(create(leaf.id, "Pod-kategorija"));
      expect(error.reason).toBe("CATEGORY_HAS_PRODUCTS");
      expect(await childrenOf(leaf.id)).toEqual([]);
    }
  });

  it("refuses a name a sibling already has (case ignored); the same name elsewhere is fine", async () => {
    const group = await create(rootId, unique("Grupa"));
    await create(group.id, "Tanjiri");
    const error = await conflict(create(group.id, "TANJIRI"));
    expect(error.reason).toBe("CATEGORY_NAME_TAKEN");

    const other = await create(rootId, unique("Druga grupa"));
    await expect(create(other.id, "Tanjiri")).resolves.toMatchObject({
      name: "Tanjiri",
    });
  });

  it("two different names with the same label get `_2`", async () => {
    const group = await create(rootId, unique("Labela"));
    const first = await create(group.id, "Čaše");
    const second = await create(group.id, "Case");
    const path = (await dbCategory(group.id)).path;
    expect((await dbCategory(first.id)).path).toBe(`${path}.case`);
    expect((await dbCategory(second.id)).path).toBe(`${path}.case_2`);
  });

  it("refuses a child under a deactivated category or under an active one below a deactivated one", async () => {
    // Its own root: the active child must be on level 2, so that a third level is still allowed below it.
    const group = await create(null, `Ugašeni korijen ${run}`);
    roots.push(group.id);
    const child = await create(group.id, "Aktivno dijete");
    await admin((tx) =>
      deactivateCategory(tx, platform, { categoryId: group.id }),
    );

    for (const parentId of [group.id, child.id]) {
      const error = await conflict(create(parentId, "Novo"));
      expect(error.reason).toBe("CATEGORY_INACTIVE");
    }
  });

  it("an unknown parent is NotFound", async () => {
    const error = await failure(
      create("11111111-1111-4111-8111-111111111111", "Siroče"),
    );
    expect(error).toBeInstanceOf(NotFound);
  });
});

// ───────────────────────── renameCategory ─────────────────────────

describe("renameCategory", () => {
  it("changes the name only, enqueues one search sync and audits before / after", async () => {
    const group = await create(rootId, unique("Staro ime"));
    const before = await dbCategory(group.id);

    const renamed = await admin((tx) =>
      renameCategory(tx, platform, { categoryId: group.id, name: "Novo ime" }),
    );
    expect(renamed.name).toBe("Novo ime");
    expect(await dbCategory(group.id)).toEqual({ ...before, name: "Novo ime" });
    expect(await syncJobs(group.id)).toBe(1);
    expect((await auditOf(group.id)).at(-1)).toMatchObject({
      action: "category.update",
      before: { name: before.name },
      after: { name: "Novo ime" },
    });

    // The same name again: nothing written, no job.
    await admin((tx) =>
      renameCategory(tx, platform, { categoryId: group.id, name: "Novo ime" }),
    );
    expect(await syncJobs(group.id)).toBe(1);
  });

  it("refuses a sibling's name; a rolled-back rename leaves no job", async () => {
    const group = await create(rootId, unique("Roditelj"));
    await create(group.id, "Prvi");
    const second = await create(group.id, "Drugi");
    const error = await conflict(
      admin((tx) =>
        renameCategory(tx, platform, { categoryId: second.id, name: "prvi" }),
      ),
    );
    expect(error.reason).toBe("CATEGORY_NAME_TAKEN");

    await failure(
      admin(async (tx) => {
        await renameCategory(tx, platform, {
          categoryId: second.id,
          name: "Treći",
        });
        throw new Error("rollback");
      }),
    );
    expect((await dbCategory(second.id)).name).toBe("Drugi");
    expect(await syncJobs(second.id)).toBe(0);
  });
});

// ───────────────────────── deactivate / reactivate ─────────────────────────

describe("deactivateCategory / reactivateCategory", () => {
  it("flip the flag once (a repeat changes nothing), enqueue a sync and audit each change", async () => {
    const group = await create(rootId, unique("Prekidač"));
    const off = await admin((tx) =>
      deactivateCategory(tx, platform, { categoryId: group.id }),
    );
    expect(off.isActive).toBe(false);
    await admin((tx) =>
      deactivateCategory(tx, platform, { categoryId: group.id }),
    );
    expect(await syncJobs(group.id)).toBe(1);

    const on = await admin((tx) =>
      reactivateCategory(tx, platform, { categoryId: group.id }),
    );
    expect(on.isActive).toBe(true);
    await admin((tx) =>
      reactivateCategory(tx, platform, { categoryId: group.id }),
    );
    expect(await syncJobs(group.id)).toBe(2);
    expect((await auditOf(group.id)).map((a) => [a.action, a.after])).toEqual([
      ["category.create", expect.anything()],
      ["category.deactivate", { isActive: false }],
      ["category.reactivate", { isActive: true }],
    ]);
  });

  it("hide the subtree from the supplier's picker; the product in it stays editable and visible to buyers", async () => {
    const group = await create(rootId, unique("Skrivena grupa"));
    const leaf = await create(group.id, "List");
    const product = await as(supplier, (tx) =>
      createProduct(tx, supplier, productInput(leaf.id)),
    );
    await as(supplier, (tx) =>
      setProductStatus(tx, supplier, {
        productId: product.id,
        event: "activate",
      }),
    );
    await admin((tx) =>
      deactivateCategory(tx, platform, { categoryId: group.id }),
    );

    const leaves = await as(supplier, (tx) => listLeafCategories(tx, supplier));
    expect(leaves.map((l) => l.id)).not.toContain(leaf.id);
    const tree = await admin((tx) => listCategoryTree(tx, platform));
    expect(JSON.stringify(tree)).toContain(leaf.id); // the platform still sees it

    // Decided 05.12.2026: products stay visible and orderable, and editable where they are.
    const edited = await as(supplier, (tx) =>
      updateProduct(
        tx,
        supplier,
        product.id,
        editableInput(leaf.id, { basePriceCents: 1500 }),
      ),
    );
    expect(edited.basePriceCents).toBe(1500);
    await expect(
      as(buyer, (tx) => getProductDetail(tx, buyer, product.id)),
    ).resolves.toMatchObject({ id: product.id });
  });
});

// ───────────────────────── products below a deactivated category ─────────────────────────

describe("assertActiveLeafCategory checks every category above the leaf (D14-A3)", () => {
  it("no new product, no move in, no activation under a deactivated PARENT", async () => {
    const group = await create(rootId, unique("Ugašen roditelj"));
    const leaf = await create(group.id, "Aktivan list");
    const other = await create(rootId, unique("Drugi list"));
    const draft = await as(supplier, (tx) =>
      createProduct(tx, supplier, productInput(leaf.id)),
    );
    const elsewhere = await as(supplier, (tx) =>
      createProduct(tx, supplier, productInput(other.id)),
    );
    await admin((tx) =>
      deactivateCategory(tx, platform, { categoryId: group.id }),
    );
    expect((await dbCategory(leaf.id)).isActive).toBe(true); // only the parent's flag

    const created = await validation(
      as(supplier, (tx) => createProduct(tx, supplier, productInput(leaf.id))),
    );
    expect(Object.keys(created.fieldErrors ?? {})).toEqual(["categoryId"]);

    await validation(
      as(supplier, (tx) =>
        updateProduct(tx, supplier, elsewhere.id, editableInput(leaf.id)),
      ),
    );
    await validation(
      as(supplier, (tx) =>
        setProductStatus(tx, supplier, {
          productId: draft.id,
          event: "activate",
        }),
      ),
    );

    // Back on: all three work again.
    await admin((tx) =>
      reactivateCategory(tx, platform, { categoryId: group.id }),
    );
    await as(supplier, (tx) =>
      setProductStatus(tx, supplier, {
        productId: draft.id,
        event: "activate",
      }),
    );
  });
});

// ───────────────────────── authorization ─────────────────────────

describe("authorization (matrix: category.create / .update / .deactivate / .reactivate — P only)", () => {
  const others = [
    ACTORS.buyerOwner,
    ACTORS.buyerMember,
    ACTORS.supplierOwner,
    ACTORS.supplierMember,
    supplier,
    buyer,
  ];

  it("every buyer and supplier actor gets not_found and nothing changes", async () => {
    const group = await create(rootId, unique("Zaštićena"));
    const calls = [
      (a: Actor, tx: Tx) =>
        createCategory(tx, a, { parentId: group.id, name: "X" }),
      (a: Actor, tx: Tx) =>
        renameCategory(tx, a, { categoryId: group.id, name: "X" }),
      (a: Actor, tx: Tx) => deactivateCategory(tx, a, { categoryId: group.id }),
      (a: Actor, tx: Tx) => reactivateCategory(tx, a, { categoryId: group.id }),
    ];
    for (const a of others) {
      for (const call of calls) {
        expect(await outcomeOf(() => as(a, (tx) => call(a, tx)))).toBe(
          "not_found",
        );
      }
    }
    expect(await dbCategory(group.id)).toMatchObject({
      name: group.name,
      isActive: true,
    });
    expect(await childrenOf(group.id)).toEqual([]);
  });

  it("RLS is the second layer: a supplier cannot insert or update a category directly", async () => {
    const error = await failure(
      as(supplier, (tx) =>
        tx.insert(categories).values({
          parentId: null,
          path: `rls_${run}`,
          slug: `rls_${run}`,
          name: "RLS",
          depth: 1,
        }),
      ),
    );
    expect(pgError(error).code).toBe("42501"); // insufficient_privilege: the policy refused the row
    const updated = await as(supplier, (tx) =>
      tx
        .update(categories)
        .set({ name: "Hakovano" })
        .where(eq(categories.id, rootId))
        .returning({ id: categories.id }),
    );
    expect(updated).toEqual([]);
  });
});

// ───────────────────────── the lock ─────────────────────────

async function waitingAdvisoryLocks(): Promise<number> {
  const res = await owner.execute<{ n: number }>(
    sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`,
  );
  return res.rows[0]!.n;
}

async function until(check: () => Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("the category lock keeps products on leaves", () => {
  it("a sub-category waits for a product being put on the leaf, then sees it", async () => {
    const leaf = await create(rootId, unique("Trka"));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let placed!: () => void;
    const productPlaced = new Promise<void>((resolve) => (placed = resolve));

    // The supplier's transaction checks the leaf, inserts the product, and stays open.
    const supplierTx = as(supplier, async (tx) => {
      await createProduct(tx, supplier, productInput(leaf.id));
      placed();
      await gate;
    });
    await productPlaced;

    const adminTx = conflict(create(leaf.id, "Prekasno"));
    await until(async () => (await waitingAdvisoryLocks()) > 0);
    release();
    await supplierTx;

    expect((await adminTx).reason).toBe("CATEGORY_HAS_PRODUCTS");
    expect(await childrenOf(leaf.id)).toEqual([]);
  });
});
