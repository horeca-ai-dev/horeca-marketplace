/**
 * Seeds the generated demo products (D8-A3) — THROUGH the product services, as each supplier's owner.
 *
 * Unlike the reference data (categories, organizations), products are created the way a supplier creates
 * them: `withTx(actor)` as `horeca_app` → `createProduct` → `setProductStatus`. So the seed data passes the
 * real validation (shared schema, leaf category, VAT rate, attribute definitions) and the real RLS
 * policies; there is no insert into `products` here.
 *
 * The owner connection is used only to LOOK UP who the actor is (organization by slug, its owner
 * membership) and the category ids by path — the seed has no session to resolve an actor from.
 *
 * Idempotent: a product is recognised by (supplier, SKU). What exists is left alone — never updated — so
 * a second run creates nothing and a supplier's later edits survive a re-seed. Create + status change of
 * one product are ONE transaction: a failed run leaves no half-made product, and the next run continues.
 *
 * Images are attached afterwards by `seedProductImages` (product-images.ts, D10-A4).
 */
import { and, asc, eq } from "drizzle-orm";
import type { Actor } from "@/server/domain/actor";
import {
  createProduct,
  listProducts,
  setProductStatus,
} from "@/server/domain/products";
import type { Db } from "../client";
import { categories, member, organization } from "../schema";
import { withTx } from "../tx";
import { DEMO_ORGS, demoOrgSlug } from "./demo-data";
import {
  DEMO_PRODUCTS,
  demoProductStatus,
  toCreateProductInput,
  type ProductSeed,
} from "./product-data";

export type ProductSeedResult = {
  productsCreated: number;
};

/** The supplier's owner as an actor — what the session would resolve to if that user were logged in. */
export async function supplierOwnerActor(
  owner: Db,
  key: string,
): Promise<Actor> {
  const [row] = await owner
    .select({ orgId: organization.id, userId: member.userId })
    .from(organization)
    .innerJoin(member, eq(member.organizationId, organization.id))
    .where(
      and(eq(organization.slug, demoOrgSlug(key)), eq(member.role, "owner")),
    )
    .orderBy(asc(member.createdAt))
    .limit(1);
  if (!row) throw new Error(`Demo supplier ${key} has no owner — seed order?`);
  return {
    userId: row.userId,
    orgId: row.orgId,
    orgType: "supplier",
    role: "owner",
  };
}

type OwnProduct = Awaited<ReturnType<typeof listProducts>>["items"][number];

/** Every product the supplier has, in any status, through the list service (it pages by 100). */
export async function ownProducts(actor: Actor): Promise<OwnProduct[]> {
  const all: OwnProduct[] = [];
  const pageSize = 100;
  for (let page = 1; ; page++) {
    const result = await withTx(actor, (tx) =>
      listProducts(tx, actor, { page, pageSize, sort: "sku", dir: "asc" }),
    );
    all.push(...result.items);
    if (page * pageSize >= result.total) return all;
  }
}

/** Every SKU the supplier already has, in any status. */
async function existingSkus(actor: Actor): Promise<Set<string>> {
  return new Set((await ownProducts(actor)).map((p) => p.sku));
}

/** One product: created as a draft, then moved to its target status — in one transaction. */
async function createDemoProduct(
  actor: Actor,
  product: ProductSeed,
  categoryId: string,
): Promise<void> {
  const status = demoProductStatus(product);
  await withTx(actor, async (tx) => {
    const created = await createProduct(
      tx,
      actor,
      toCreateProductInput(product, categoryId),
    );
    if (status === "draft") return;
    await setProductStatus(tx, actor, {
      productId: created.id,
      event: status === "active" ? "activate" : "archive",
    });
  });
}

/**
 * Creates every missing demo product. `owner` is the seed's owner connection (lookups only).
 * `data` is a parameter so the scraped seed (D13-A3) can pass its own list.
 */
export async function seedProducts(
  owner: Db,
  data: Record<string, ProductSeed[]> = DEMO_PRODUCTS,
): Promise<ProductSeedResult> {
  const categoryRows = await owner
    .select({ id: categories.id, path: categories.path })
    .from(categories);
  const categoryIdByPath = new Map(categoryRows.map((c) => [c.path, c.id]));

  let productsCreated = 0;
  for (const org of DEMO_ORGS) {
    const products = data[org.key];
    if (org.type !== "supplier" || !products) continue;

    const actor = await supplierOwnerActor(owner, org.key);
    const existing = await existingSkus(actor);

    for (const product of products) {
      if (existing.has(product.sku)) continue;
      const categoryId = categoryIdByPath.get(product.category);
      if (!categoryId) {
        throw new Error(
          `Category ${product.category} of ${product.sku} is not seeded`,
        );
      }
      await createDemoProduct(actor, product, categoryId);
      productsCreated += 1;
    }
  }
  return { productsCreated };
}
