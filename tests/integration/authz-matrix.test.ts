/**
 * D14-B1 — the authorization matrix at the SERVICE level, with real foreign ids (IDOR).
 *
 * `policy-matrix.test.ts` proves that PERMISSIONS says what permission-matrix.md says. This file proves that the
 * SERVICES do it: every implemented action is called as each kind of actor — buyer / supplier × owner / member, the
 * platform, and an organization of the same type that owns nothing here — on a real, migrated Postgres with RLS on.
 * An action that targets a resource gets the REAL id of organization A's resource, so for organization B it is a
 * foreign id that exists (the IDOR case), not a made-up one.
 *
 * The expected outcome is read from the document (`parseAllowed` + `expectedOutcome`, written independently of
 * `decide()`): another area → not found · a foreign resource → not found (the platform may cross organizations) · a
 * member doing an owner action → forbidden · otherwise allowed. Where a service rightly answers something else, the
 * case lists that as a deviation WITH its reason.
 *
 * Every call runs in its own transaction that is rolled back afterwards, so the cases cannot change each other
 * (a deactivated category, a cancelled import). Part 1 (#247): account & organization, catalogue, categories, CSV;
 * part 2 adds orders & money.
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  getBankDetails,
  updateBankDetails,
} from "@/server/domain/bank-details";
import {
  archiveLocation,
  createLocation,
  listLocations,
  updateLocation,
} from "@/server/domain/buyer-locations";
import {
  createCategory,
  deactivateCategory,
  listCategoryTree,
  reactivateCategory,
  renameCategory,
} from "@/server/domain/categories";
import {
  cancelCsvImport,
  confirmCsvImport,
  createCsvImport,
  getCsvImport,
} from "@/server/domain/csv-imports";
import { listMyOrganizations } from "@/server/domain/my-organizations";
import { getOrgProfile, updateOrgProfile } from "@/server/domain/org-profile";
import { PERMISSIONS, type Action } from "@/server/domain/policy";
import {
  addProductImage,
  deleteProductImage,
  reorderProductImages,
} from "@/server/domain/product-images";
import {
  createProduct,
  getProduct,
  listProducts,
  setProductStatus,
  updateProduct,
} from "@/server/domain/products";
import {
  expectedOutcome,
  outcomeOf,
  parseAllowed,
  parseMatrixRows,
  type ServiceOutcome,
} from "@/server/domain/testing/authz-harness";
import { stopWebBoss } from "@/server/jobs/boss";
import { csvImportKey, productOriginalKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { categories, csvImports, orgProfiles, productImages, products } = schema;

// ── The document ────────────────────────────────────────────────────────────────────────────────
const documented = new Map(
  parseMatrixRows(
    readFileSync(
      new URL(
        "../../docs/decisions-9-11/permission-matrix.md",
        import.meta.url,
      ),
      "utf8",
    ),
  ).flatMap((row) => row.actions.map((name) => [name, row.allowed])),
);

// ── The organizations and actors ────────────────────────────────────────────────────────────────
const run = randomBytes(4).toString("hex");
const ORG = {
  buyerA: `t_azBuyA_${run}`,
  buyerB: `t_azBuyB_${run}`,
  supplierA: `t_azSupA_${run}`,
  supplierB: `t_azSupB_${run}`,
  platform: `t_azPlat_${run}`,
} as const;
const orgIds = Object.values(ORG);
const orgTypeOf = (org: string): Actor["orgType"] =>
  org === ORG.platform
    ? "platform"
    : org === ORG.buyerA || org === ORG.buyerB
      ? "buyer"
      : "supplier";

const actor = (org: string, role: Actor["role"]): Actor => ({
  userId: `u_${org}_${role}`,
  orgId: org,
  orgType: orgTypeOf(org),
  role,
});

/** A owns every resource below; B is the same type and owns nothing here — for B, A's ids are foreign. */
const WHO = {
  buyerAOwner: actor(ORG.buyerA, "owner"),
  buyerAMember: actor(ORG.buyerA, "member"),
  buyerBOwner: actor(ORG.buyerB, "owner"),
  supplierAOwner: actor(ORG.supplierA, "owner"),
  supplierAMember: actor(ORG.supplierA, "member"),
  supplierBOwner: actor(ORG.supplierB, "owner"),
  platform: actor(ORG.platform, "owner"),
} as const;
type Who = keyof typeof WHO;
const everybody = Object.keys(WHO) as Who[];

const taxIds = new Map<string, string>(
  orgIds.map((org) => [org, String(randomInt(10_000_000, 99_999_999))]),
);

// ── Organization A's resources (filled in beforeAll) ────────────────────────────────────────────
const w = {
  rootId: "",
  leafId: "",
  productA: "", // supplier A's draft product (no other organization sees a draft)
  imageA: "", // a ready image of productA
  locationA: "", // buyer A's non-default delivery location
  importA: "", // supplier A's validated CSV import with one valid row
};

// ── The cases ───────────────────────────────────────────────────────────────────────────────────
type Case = {
  action: Action;
  /** What the call names: nothing (the actor's own organization) or a resource owned by this organization. */
  target: "context" | { owner: string };
  call: (tx: Tx, a: Actor) => Promise<unknown>;
  /** Where the service rightly answers something other than the document's simple rule — always with the reason. */
  deviations?: Partial<Record<Who, { outcome: ServiceOutcome; why: string }>>;
};

const unique = () => `${run}-${randomBytes(3).toString("hex")}`;

const profileInput = (a: Actor) => ({
  legalName: `Firma ${a.orgId}`,
  taxId: taxIds.get(a.orgId)!, // unchanged: a new tax id could collide
  addressLine: "Nova ulica 2",
  city: "Nikšić",
  postalCode: "81400",
  contactEmail: `${a.orgId.toLowerCase()}@example.test`,
});

const locationInput = {
  label: "Magacin",
  addressLine: "Ulica 3",
  city: "Bar",
  postalCode: "85000",
};

const productInput = () => ({
  categoryId: w.leafId,
  name: "Tacna za posluživanje",
  unit: "piece" as const,
  minOrderQty: 1,
  orderStep: 1,
  basePriceCents: 1500,
  vatRateBps: 2100,
  attributes: {},
});

const CASES: Case[] = [
  // ── Account & organization
  {
    action: "org.switchActive",
    target: "context",
    call: (tx, a) => listMyOrganizations(tx, a),
  },
  {
    action: "orgProfile.view",
    target: "context",
    call: (tx, a) => getOrgProfile(tx, a),
  },
  {
    action: "orgProfile.update",
    target: "context",
    call: (tx, a) => updateOrgProfile(tx, a, profileInput(a)),
  },
  {
    action: "supplierProfile.viewBankDetails",
    target: "context",
    call: (tx, a) => getBankDetails(tx, a),
    deviations: {
      platform: {
        outcome: "not_found",
        why: "getBankDetails reads the ACTOR's own IBAN and the platform has none; no service reads a supplier's IBAN for the platform yet (found 05.12.2026, D14-B1)",
      },
    },
  },
  {
    action: "supplierProfile.updateBankDetails",
    target: "context",
    call: (tx, a) =>
      updateBankDetails(tx, a, { iban: "ME25505000012345678951" }),
  },
  {
    action: "buyerLocation.list",
    target: "context",
    call: (tx, a) => listLocations(tx, a),
  },
  {
    action: "buyerLocation.create",
    target: "context",
    call: (tx, a) => createLocation(tx, a, locationInput),
  },
  {
    action: "buyerLocation.update",
    target: { owner: ORG.buyerA },
    call: (tx, a) =>
      updateLocation(tx, a, { locationId: w.locationA, ...locationInput }),
  },
  {
    action: "buyerLocation.archive",
    target: { owner: ORG.buyerA },
    call: (tx, a) => archiveLocation(tx, a, { locationId: w.locationA }),
  },

  // ── Catalogue
  {
    action: "product.view",
    target: { owner: ORG.supplierA },
    call: (tx, a) => getProduct(tx, a, w.productA),
  },
  {
    action: "product.list",
    target: "context",
    call: (tx, a) => listProducts(tx, a),
  },
  {
    action: "product.create",
    target: "context",
    call: (tx, a) =>
      createProduct(tx, a, { sku: `AZ-${unique()}`, ...productInput() }),
  },
  {
    action: "product.update",
    target: { owner: ORG.supplierA },
    call: (tx, a) => updateProduct(tx, a, w.productA, productInput()),
  },
  {
    action: "product.setStatus",
    target: { owner: ORG.supplierA },
    call: (tx, a) =>
      setProductStatus(tx, a, { productId: w.productA, event: "archive" }),
  },
  {
    action: "productImage.upload",
    target: { owner: ORG.supplierA },
    call: (tx, a) =>
      addProductImage(tx, a, {
        productId: w.productA,
        imageId: randomUUID(),
        contentType: "image/jpeg",
        sizeBytes: 100,
      }),
  },
  {
    action: "productImage.delete",
    target: { owner: ORG.supplierA },
    call: (tx, a) => deleteProductImage(tx, a, { imageId: w.imageA }),
  },
  {
    action: "productImage.reorder",
    target: { owner: ORG.supplierA },
    call: (tx, a) =>
      reorderProductImages(tx, a, {
        productId: w.productA,
        imageIds: [w.imageA],
      }),
  },
  {
    action: "csvImport.upload",
    target: "context",
    call: (tx, a) =>
      createCsvImport(tx, a, {
        importId: randomUUID(),
        categoryId: w.leafId,
        filename: "ponuda.csv",
      }),
    deviations: {
      supplierAOwner: {
        outcome: "conflict",
        why: "A already has an import that has not finished (importA): one per supplier — checked after the permission",
      },
      supplierAMember: {
        outcome: "conflict",
        why: "the same organization A, the same open import",
      },
    },
  },
  {
    action: "csvImport.confirm",
    target: { owner: ORG.supplierA },
    call: (tx, a) => confirmCsvImport(tx, a, w.importA),
  },
  {
    action: "csvImport.cancel",
    target: { owner: ORG.supplierA },
    call: (tx, a) => cancelCsvImport(tx, a, w.importA),
  },
  {
    action: "csvImport.view",
    target: { owner: ORG.supplierA },
    call: (tx, a) => getCsvImport(tx, a, w.importA),
  },

  // ── Categories (the platform's; no organization owns a category)
  {
    action: "category.view",
    target: "context",
    call: (tx, a) => listCategoryTree(tx, a),
  },
  {
    action: "category.create",
    target: "context",
    call: (tx, a) =>
      createCategory(tx, a, { parentId: w.rootId, name: `Nova ${unique()}` }),
  },
  {
    action: "category.update",
    target: "context",
    call: (tx, a) =>
      renameCategory(tx, a, { categoryId: w.leafId, name: `Ime ${unique()}` }),
  },
  {
    action: "category.deactivate",
    target: "context",
    call: (tx, a) => deactivateCategory(tx, a, { categoryId: w.leafId }),
  },
  {
    action: "category.reactivate",
    target: "context",
    call: (tx, a) => reactivateCategory(tx, a, { categoryId: w.leafId }),
  },
];

/** The namespaces part 1 covers; part 2 widens this to every action. */
const PART_1 = [
  "org.",
  "orgProfile.",
  "supplierProfile.",
  "supplier.",
  "buyerLocation.",
  "catalogue.",
  "product.",
  "productImage.",
  "csvImport.",
  "category.",
  "attribute.",
];

/** In PERMISSIONS and the document, but no service exists yet — nothing to call. */
const NOT_BUILT: Record<string, string> = {
  "supplier.suspend": "no service yet (admin supplier management)",
  "supplier.reinstate": "no service yet (admin supplier management)",
  "supplier.setCommissionOverride": "no service yet",
  "product.moderate": "no service yet (stretch)",
  "attribute.create": "no service yet (attributes come from the seed)",
  "attribute.update": "no service yet",
  "attribute.deactivate": "no service yet",
};

/** Tested elsewhere at the service level, with a reason it is not repeated here. */
const COVERED_ELSEWHERE: Record<string, string> = {
  "catalogue.search":
    "search-products.test.ts: every actor may search; what each one sees (visibility) is tested there against a real Meilisearch",
};

// ── Running one call ────────────────────────────────────────────────────────────────────────────
class Rollback extends Error {}

/** How the call ended, in a transaction that is always rolled back. */
async function attempt(c: Case, a: Actor): Promise<ServiceOutcome> {
  let outcome: ServiceOutcome | undefined;
  try {
    await withTx(a, async (tx) => {
      outcome = await outcomeOf(() => c.call(tx, a));
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return outcome!;
}

function expected(c: Case, who: Who): ServiceOutcome {
  const deviation = c.deviations?.[who];
  if (deviation) return deviation.outcome;
  const a = WHO[who];
  const cell = documented.get(c.action);
  if (cell === undefined)
    throw new Error(`${c.action} is not in permission-matrix.md`);
  const kind =
    c.target === "context"
      ? "none"
      : c.target.owner === a.orgId
        ? "own"
        : "foreign";
  const outcome = expectedOutcome(parseAllowed(cell), a, kind);
  return outcome === "allow" ? "allowed" : outcome;
}

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  const now = new Date();
  const people = Object.values(WHO);
  await owner.insert(schema.user).values(
    people.map((p) => ({
      id: p.userId,
      name: p.userId,
      email: `${p.userId.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(schema.member).values(
    people.map((p) => ({
      id: `m_${p.userId}`,
      organizationId: p.orgId,
      userId: p.userId,
      role: p.role,
      createdAt: now,
    })),
  );
  await owner.insert(orgProfiles).values(
    orgIds.map((org) => ({
      organizationId: org,
      type: orgTypeOf(org),
      status: "approved" as const,
      legalName: `Firma ${org}`,
      taxId: taxIds.get(org)!,
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${org.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.supplierProfiles)
    .values(
      [ORG.supplierA, ORG.supplierB].map((org) => ({ organizationId: org })),
    );
  await owner.transaction((tx) => seedSettings(tx)); // VAT rates; idempotent

  const path = `taz_${run}`;
  const [root] = await owner
    .insert(categories)
    .values({ parentId: null, path, slug: path, name: `Az ${run}`, depth: 1 })
    .returning({ id: categories.id });
  w.rootId = root!.id;
  const [leaf] = await owner
    .insert(categories)
    .values({
      parentId: w.rootId,
      path: `${path}.leaf`,
      slug: `${path}-leaf`,
      name: `List ${run}`,
      depth: 2,
    })
    .returning({ id: categories.id });
  w.leafId = leaf!.id;

  const [product] = await owner
    .insert(products)
    .values({
      supplierOrgId: ORG.supplierA,
      categoryId: w.leafId,
      sku: `AZ-A-${run}`,
      name: "Poslužavnik",
      basePriceCents: 1000,
      vatRateBps: 2100,
      attributes: {},
    })
    .returning({ id: products.id });
  w.productA = product!.id;

  w.imageA = randomUUID();
  await owner.insert(productImages).values({
    id: w.imageA,
    productId: w.productA,
    supplierOrgId: ORG.supplierA,
    position: 0,
    originalKey: productOriginalKey(w.imageA),
    contentType: "image/jpeg",
    sizeBytes: 100,
    status: "ready",
    width: 800,
    height: 600,
  });

  const [location] = await owner
    .insert(schema.buyerLocations)
    .values({ organizationId: ORG.buyerA, ...locationInput, isDefault: false })
    .returning({ id: schema.buyerLocations.id });
  w.locationA = location!.id;

  w.importA = randomUUID();
  await owner.insert(csvImports).values({
    id: w.importA,
    supplierOrgId: ORG.supplierA,
    categoryId: w.leafId,
    createdByUserId: WHO.supplierAOwner.userId,
    fileKey: csvImportKey(w.importA),
    filename: "ponuda.csv",
    status: "validated",
    totalRows: 1,
    validRows: 1,
  });
});

afterAll(async () => {
  await owner
    .delete(csvImports)
    .where(inArray(csvImports.supplierOrgId, orgIds));
  await owner
    .delete(productImages)
    .where(inArray(productImages.supplierOrgId, orgIds));
  await owner.delete(products).where(inArray(products.supplierOrgId, orgIds));
  await owner
    .delete(schema.buyerLocations)
    .where(inArray(schema.buyerLocations.organizationId, orgIds));
  await owner.execute(
    sql`delete from categories where path <@ ${`taz_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`taz_${run}`}::ltree`,
  );
  await owner
    .delete(schema.supplierProfiles)
    .where(inArray(schema.supplierProfiles.organizationId, orgIds));
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.member)
    .where(inArray(schema.member.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner.delete(schema.user).where(
    inArray(
      schema.user.id,
      Object.values(WHO).map((p) => p.userId),
    ),
  );
  await ownerPool.end();
  await stopWebBoss(); // product, category and CSV services enqueue jobs (rolled back with their transaction)
  await closeDb();
});

// ── The tests ───────────────────────────────────────────────────────────────────────────────────
describe("authorization matrix, service level (part 1: account, catalogue, categories, CSV)", () => {
  it("every action of these namespaces has a case — or is listed as not built / covered elsewhere, with a reason", () => {
    const inScope = Object.keys(PERMISSIONS).filter((name) =>
      PART_1.some((prefix) => name.startsWith(prefix)),
    );
    const cased = new Set(CASES.map((c) => c.action));
    const missing = inScope.filter(
      (name) =>
        !cased.has(name as Action) &&
        !(name in NOT_BUILT) &&
        !(name in COVERED_ELSEWHERE),
    );
    expect(missing).toEqual([]);
    // A listed action that has a case after all, or that no longer exists, is a stale entry.
    for (const name of [
      ...Object.keys(NOT_BUILT),
      ...Object.keys(COVERED_ELSEWHERE),
    ]) {
      expect(Object.hasOwn(PERMISSIONS, name)).toBe(true);
      expect(cased.has(name as Action)).toBe(false);
    }
  });

  it.each(CASES.map((c) => [c.action, c] as const))(
    "%s: each actor gets what the document says",
    async (_action, c) => {
      const actual: Partial<Record<Who, ServiceOutcome>> = {};
      const want: Partial<Record<Who, ServiceOutcome>> = {};
      for (const who of everybody) {
        actual[who] = await attempt(c, WHO[who]);
        want[who] = expected(c, who);
      }
      expect(actual).toEqual(want);
    },
  );

  it("a foreign actor's denial is about the resource, not a broken call: the owner of the resource is allowed", () => {
    // Guards against a case that is denied for everybody (a wrong id would pass every "not found" check).
    for (const c of CASES.filter((c) => c.target !== "context")) {
      const owners = everybody.filter(
        (who) => c.target !== "context" && WHO[who].orgId === c.target.owner,
      );
      expect(owners.some((who) => expected(c, who) === "allowed")).toBe(true);
    }
  });
});
