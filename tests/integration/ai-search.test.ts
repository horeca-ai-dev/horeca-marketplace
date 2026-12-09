/**
 * AI natural-language search — part 1 of D18-B1, the STUB behind the contract for D18-A1 (`src/server/ai/search.ts`).
 *
 * What part 1 promises and part 2 must keep: every organization type may ask (matrix: B*, S*, P), AI off refuses
 * before anything happens, the query is 3–100 characters, and a `ready` interpretation is a filter object the
 * catalogue accepts — an active category whose every ancestor is active, an attribute that is filterable there, an
 * option it has. The canned values themselves are the stub's and are replaced by the model's in part 2.
 *
 *   a0_<run> (INACTIVE) └─ leaf  colour enum (red)      — must never be chosen
 *   a1_<run> (active)   └─ leaf  finish enum (matte | gloss)
 */
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { env } from "@/env.core";
import { searchProductsSchema } from "@/lib/schemas/search";
import { getSearchInterpretation, interpretSearch } from "@/server/ai/search";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, Validation } from "@/server/domain/errors";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { categories, categoryAttributes } = schema;

const run = randomBytes(4).toString("hex");
const actor = (orgType: Actor["orgType"], role: Actor["role"]): Actor => ({
  userId: `u_ais_${orgType}_${role}_${run}`,
  orgId: `t_ais_${orgType}_${run}`,
  orgType,
  role,
});
const buyerMember = actor("buyer", "member");
const everybody = [
  actor("buyer", "owner"),
  buyerMember,
  actor("supplier", "owner"),
  actor("supplier", "member"),
  actor("platform", "owner"),
];

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);
const REQUEST_ID = "11111111-1111-4111-8111-111111111111";

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

const paths = [`a0_${run}`, `a1_${run}`];
let inactiveLeafId: string;

/** A root and its leaf, the leaf with one filterable enum attribute. */
async function tree(path: string, rootActive: boolean, options: string[]) {
  const [root] = await owner
    .insert(categories)
    .values({
      parentId: null,
      path,
      slug: path,
      name: `Root ${path}`,
      depth: 1,
      isActive: rootActive,
    })
    .returning({ id: categories.id });
  const [leaf] = await owner
    .insert(categories)
    .values({
      parentId: root!.id,
      path: `${path}.leaf`,
      slug: `${path}-leaf`,
      name: `Leaf ${path}`,
      depth: 2,
    })
    .returning({ id: categories.id });
  await owner.insert(categoryAttributes).values({
    categoryId: leaf!.id,
    key: "finish",
    label: "Obrada",
    type: "enum",
    filterable: true,
    options: options.map((value) => ({ value, label: value })),
  });
  return leaf!.id;
}

beforeAll(async () => {
  inactiveLeafId = await tree(paths[0]!, false, ["red"]);
  await tree(paths[1]!, true, ["matte", "gloss"]);
});

beforeEach(() => {
  vi.stubEnv("AI_ENABLED", "true");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  for (const path of paths) {
    await owner.execute(
      sql`delete from category_attributes where category_id in (select id from categories where path <@ ${path}::ltree)`,
    );
    await owner.execute(
      sql`delete from categories where path <@ ${path}::ltree and depth = 2`,
    );
    await owner.execute(
      sql`delete from categories where path = ${path}::ltree`,
    );
  }
  await ownerPool.end();
  await closeDb();
});

describe("interpretSearch (stub)", () => {
  it("answers a request id for every organization type", async () => {
    for (const a of everybody) {
      const answer = await as(a, (tx) =>
        interpretSearch(tx, a, { query: "nerđajuća kolica do 200 eura" }),
      );
      expect(answer.requestId).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("is refused while AI is off (the default)", async () => {
    vi.stubEnv("AI_ENABLED", "false");
    const error = await failure(
      as(buyerMember, (tx) =>
        interpretSearch(tx, buyerMember, { query: "kolica" }),
      ),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("AI_DISABLED");
  });

  it("rejects a query that is too short, and unknown keys", async () => {
    const short = await failure(
      as(buyerMember, (tx) =>
        interpretSearch(tx, buyerMember, { query: " a " }),
      ),
    );
    expect(Object.keys((short as Validation).fieldErrors)).toEqual(["query"]);

    const extra = await failure(
      as(buyerMember, (tx) =>
        interpretSearch(tx, buyerMember, {
          query: "kolica",
          orgId: "someone",
        } as never),
      ),
    );
    expect(extra).toBeInstanceOf(Validation);
  });
});

describe("getSearchInterpretation (stub)", () => {
  it("answers a ready interpretation the catalogue accepts: an active category, a filterable attribute, its option", async () => {
    const view = await as(buyerMember, (tx) =>
      getSearchInterpretation(tx, buyerMember, { requestId: REQUEST_ID }),
    );
    expect(view).toMatchObject({
      requestId: REQUEST_ID,
      status: "ready",
      failureCode: null,
    });
    const filters = view.filters!;
    expect(searchProductsSchema.safeParse(filters).success).toBe(true);
    expect(filters.maxPriceCents).toBe(20_000);
    expect(filters.categoryId).toBeDefined();
    expect(filters.categoryId).not.toBe(inactiveLeafId);

    // The attribute and its option exist on that category, active and filterable; no category above it is inactive.
    const [key, values] = Object.entries(filters.attributes!)[0]!;
    const check = await owner.execute<{ ok: boolean }>(sql`
      select exists (
        select 1 from category_attributes ca
        join categories c on c.id = ca.category_id
        where c.id = ${filters.categoryId} and ca.key = ${key}
          and ca.is_active and ca.filterable and ca.type = 'enum'
          and ca.options @> ${JSON.stringify([{ value: (values as string[])[0] }])}::jsonb
          and not exists (select 1 from categories a where a.path @> c.path and not a.is_active)
      ) as ok`);
    expect(check.rows[0]!.ok).toBe(true);
  });

  it("rejects a request id that is not a uuid; refused while AI is off", async () => {
    const bad = await failure(
      as(buyerMember, (tx) =>
        getSearchInterpretation(tx, buyerMember, { requestId: "1" }),
      ),
    );
    expect(bad).toBeInstanceOf(Validation);

    vi.stubEnv("AI_ENABLED", "false");
    const off = await failure(
      as(buyerMember, (tx) =>
        getSearchInterpretation(tx, buyerMember, { requestId: REQUEST_ID }),
      ),
    );
    expect((off as Conflict).reason).toBe("AI_DISABLED");
  });
});
