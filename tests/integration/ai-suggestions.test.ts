/**
 * AI attribute suggestions — part 1 of D17-B1, the STUB behind the contract for D17-A1 (`src/server/ai/suggestions.ts`).
 *
 * What part 1 promises and parts 2–3 must keep: who may ask (a supplier member, not suspended), what is checked before
 * anything else happens (AI on, an active leaf category, a description of 20–5000 characters), and that every
 * suggested field is a value the category's generated attribute schema accepts. The canned values themselves are the
 * stub's and are replaced by the model's in part 3.
 *
 *   Root (active)   weight_kg 0–500 kg (inherited)
 *   └─ Leaf         finish enum (matte | gloss) · dishwasher boolean · note text · old_flag (INACTIVE)
 */
import { randomBytes, randomInt } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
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
import {
  getAttributeSuggestion,
  requestAttributeSuggestion,
} from "@/server/ai/suggestions";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { categories, categoryAttributes, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_aiA_${run}`;
const supplierS = `t_aiS_${run}`; // suspended
const buyer = `t_aiBuy_${run}`;
const orgIds = [supplierA, supplierS, buyer];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const memberA = actor(supplierA, "supplier", "member");
const suspended = actor(supplierS, "supplier");
const buyerActor = actor(buyer, "buyer");
const platformActor = actor(`t_aiPlat_${run}`, "platform");

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

const rootPath = `tai_${run}`;
let rootId: string;
let leafId: string;

const DESCRIPTION =
  "Tacna od nerđajućeg čelika, mat završna obrada, 1,2 kg, može u mašinu za suđe.";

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

  const [root] = await owner
    .insert(categories)
    .values({
      parentId: null,
      path: rootPath,
      slug: rootPath,
      name: "AI korijen",
      depth: 1,
      position: 0,
    })
    .returning({ id: categories.id });
  rootId = root!.id;
  const [leaf] = await owner
    .insert(categories)
    .values({
      parentId: rootId,
      path: `${rootPath}.leaf`,
      slug: `${rootPath}-leaf`,
      name: "AI list",
      depth: 2,
      position: 0,
    })
    .returning({ id: categories.id });
  leafId = leaf!.id;

  await owner.insert(categoryAttributes).values([
    {
      categoryId: rootId,
      key: "weight_kg",
      label: "Težina",
      type: "number",
      unit: "kg",
      minValue: "0",
      maxValue: "500",
      position: 0,
    },
    {
      categoryId: leafId,
      key: "finish",
      label: "Završna obrada",
      type: "enum",
      options: [
        { value: "matte", label: "Mat" },
        { value: "gloss", label: "Sjaj" },
      ],
      position: 0,
    },
    {
      categoryId: leafId,
      key: "dishwasher",
      label: "Mašina za suđe",
      type: "boolean",
      position: 1,
    },
    {
      categoryId: leafId,
      key: "note",
      label: "Napomena",
      type: "text",
      position: 2,
    },
    {
      categoryId: leafId,
      key: "old_flag",
      label: "Staro",
      type: "boolean",
      position: 3,
      isActive: false,
    },
  ]);
});

beforeEach(() => {
  vi.stubEnv("AI_ENABLED", "true");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await owner.execute(
    sql`delete from category_attributes where category_id in (select id from categories where path <@ ${rootPath}::ltree)`,
  );
  await owner.execute(
    sql`delete from categories where path <@ ${rootPath}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${rootPath}::ltree`,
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

describe("requestAttributeSuggestion (stub)", () => {
  it("answers a request id for a supplier member", async () => {
    const answer = await as(memberA, (tx) =>
      requestAttributeSuggestion(tx, memberA, {
        categoryId: leafId,
        description: DESCRIPTION,
      }),
    );
    expect(answer).toEqual({ requestId: leafId }); // stub: the id is the category's
  });

  it("is refused while AI is off (the default), before anything is read", async () => {
    vi.stubEnv("AI_ENABLED", "false");
    const error = await failure(
      as(memberA, (tx) =>
        requestAttributeSuggestion(tx, memberA, {
          categoryId: leafId,
          description: DESCRIPTION,
        }),
      ),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("AI_DISABLED");
  });

  it("is not for buyers or the platform (another area → not found)", async () => {
    for (const a of [buyerActor, platformActor]) {
      const error = await failure(
        as(a, (tx) =>
          requestAttributeSuggestion(tx, a, {
            categoryId: leafId,
            description: DESCRIPTION,
          }),
        ),
      );
      expect(error).toBeInstanceOf(NotFound);
    }
  });

  it("refuses a suspended supplier (its catalogue is read-only)", async () => {
    const error = await failure(
      as(suspended, (tx) =>
        requestAttributeSuggestion(tx, suspended, {
          categoryId: leafId,
          description: DESCRIPTION,
        }),
      ),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect((error as Conflict).reason).toBe("SUPPLIER_SUSPENDED");
  });

  it("needs an active LEAF category", async () => {
    const error = await failure(
      as(memberA, (tx) =>
        requestAttributeSuggestion(tx, memberA, {
          categoryId: rootId,
          description: DESCRIPTION,
        }),
      ),
    );
    expect(error).toBeInstanceOf(Validation);
    expect(Object.keys((error as Validation).fieldErrors)).toEqual([
      "categoryId",
    ]);
  });

  it("rejects a description that is too short, and unknown keys", async () => {
    const short = await failure(
      as(memberA, (tx) =>
        requestAttributeSuggestion(tx, memberA, {
          categoryId: leafId,
          description: "  kratko  ",
        }),
      ),
    );
    expect(short).toBeInstanceOf(Validation);
    expect(Object.keys((short as Validation).fieldErrors)).toEqual([
      "description",
    ]);

    const extra = await failure(
      as(memberA, (tx) =>
        requestAttributeSuggestion(tx, memberA, {
          categoryId: leafId,
          description: DESCRIPTION,
          supplierOrgId: supplierA,
        } as never),
      ),
    );
    expect(extra).toBeInstanceOf(Validation);
  });
});

describe("getAttributeSuggestion (stub)", () => {
  it("answers a ready suggestion: active, non-text attributes only, each valid for the category", async () => {
    const view = await as(memberA, (tx) =>
      getAttributeSuggestion(tx, memberA, { requestId: leafId }),
    );
    expect(view).toEqual({
      requestId: leafId,
      status: "ready",
      fields: [
        { key: "weight_kg", value: 0 },
        { key: "finish", value: "matte" },
        { key: "dishwasher", value: true },
      ],
      droppedCount: 0,
      failureCode: null,
    });
  });

  it("an unknown request id → not found", async () => {
    const error = await failure(
      as(memberA, (tx) =>
        getAttributeSuggestion(tx, memberA, {
          requestId: "11111111-1111-4111-8111-111111111111",
        }),
      ),
    );
    expect(error).toBeInstanceOf(NotFound);
  });

  it("is refused while AI is off, and is not for buyers", async () => {
    vi.stubEnv("AI_ENABLED", "false");
    const off = await failure(
      as(memberA, (tx) =>
        getAttributeSuggestion(tx, memberA, { requestId: leafId }),
      ),
    );
    expect((off as Conflict).reason).toBe("AI_DISABLED");

    vi.stubEnv("AI_ENABLED", "true");
    const buyerError = await failure(
      as(buyerActor, (tx) =>
        getAttributeSuggestion(tx, buyerActor, { requestId: leafId }),
      ),
    );
    expect(buyerError).toBeInstanceOf(NotFound);
  });
});
