/**
 * Deleting and reordering product images (D6-B4) against a real, migrated Postgres with RLS on and a real Garage:
 * `deleteProductImage` (row + purge job in one transaction), `reorderProductImages` (migration 0008's deferrable
 * uniqueness — including the case of eight images), the `image.purge` processor, and the race between a delete and a
 * resize job that is still working on the same image. Nothing is mocked except the one place where a moment must be
 * forced.
 *
 * Fixtures are committed as horeca_owner and removed in afterAll (rows, stored objects and queued jobs).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import sharp from "sharp";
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
import { MAX_PRODUCT_IMAGES } from "@/lib/schemas/product-image";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import {
  deleteProductImage,
  listMainImages,
  listProductImages,
  reorderProductImages,
} from "@/server/domain/product-images";
import { stopWebBoss } from "@/server/jobs/boss";
import { processImagePurge } from "@/server/jobs/image-purge";
import { processImageResize } from "@/server/jobs/image-resize";
import { storage } from "@/server/storage";
import {
  IMAGE_WIDTHS,
  productImageKey,
  productImagePrefix,
  productOriginalKey,
} from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, productImages, categories, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_eA_${run}`;
const supplierB = `t_eB_${run}`;
const supplierS = `t_eS_${run}`; // suspended
const buyer = `t_eBuy_${run}`;
const orgIds = [supplierA, supplierB, supplierS, buyer];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const ownerA = actor(supplierA, "supplier");
const memberA = actor(supplierA, "supplier", "member");
const ownerB = actor(supplierB, "supplier");
const suspended = actor(supplierS, "supplier");
const buyerActor = actor(buyer, "buyer");

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

let categoryId: string;
const imageIds: string[] = [];

// ───────────────────────── helpers ─────────────────────────

let n = 0;
async function seedProduct(
  over: Partial<typeof products.$inferInsert> = {},
): Promise<typeof products.$inferSelect> {
  n += 1;
  const [row] = await owner
    .insert(products)
    .values({
      supplierOrgId: supplierA,
      categoryId,
      sku: `EDIT-${run}-${n}`,
      name: "Fixture",
      basePriceCents: 1000,
      vatRateBps: 2100,
      attributes: {},
      ...over,
    })
    .returning();
  return row!;
}

/** An image row of a product at a position, with objects in the bucket (an original and the three sizes). */
async function seedImage(
  productId: string,
  position: number,
  over: Partial<typeof productImages.$inferInsert> & {
    withSizes?: boolean;
  } = {},
): Promise<string> {
  const { withSizes = true, ...columns } = over;
  const id = randomUUID();
  imageIds.push(id);
  await storage.put(productOriginalKey(id), Buffer.from("original"), {
    contentType: "image/jpeg",
  });
  if (withSizes) {
    for (const width of IMAGE_WIDTHS) {
      await storage.put(productImageKey(id, width), Buffer.from("size"), {
        contentType: "image/webp",
      });
    }
  }
  await owner.insert(productImages).values({
    id,
    productId,
    supplierOrgId: supplierA,
    position,
    originalKey: productOriginalKey(id),
    contentType: "image/jpeg",
    sizeBytes: 100,
    status: "ready",
    width: 800,
    height: 600,
    ...columns,
  });
  return id;
}

/** A product with `count` images at positions 0 … count-1; returns the ids in position order. */
async function productWithImages(count: number, who = supplierA) {
  const product = await seedProduct({ supplierOrgId: who });
  const ids: string[] = [];
  for (let position = 0; position < count; position += 1) {
    ids.push(await seedImage(product.id, position, { supplierOrgId: who }));
  }
  return { product, ids };
}

const positionsOf = async (productId: string) =>
  (
    await owner
      .select({ id: productImages.id, position: productImages.position })
      .from(productImages)
      .where(eq(productImages.productId, productId))
      .orderBy(productImages.position)
  ).map((r) => [r.id, r.position] as const);

const orderOf = async (productId: string) =>
  (await positionsOf(productId)).map(([id]) => id);

const rowExists = async (id: string) =>
  (await owner.select().from(productImages).where(eq(productImages.id, id)))
    .length === 1;

async function purgeJobs(imageId: string): Promise<unknown[]> {
  const res = await owner.execute<{ data: unknown }>(
    sql`select data from pgboss.job where name = 'image.purge' and data->>'imageId' = ${imageId}`,
  );
  return res.rows.map((r) => r.data);
}

/** The keys under an image's prefix, sorted. */
async function objectsOf(imageId: string): Promise<string[]> {
  const { objects } = await storage.list(productImagePrefix(imageId));
  return objects.map((o) => o.key).sort();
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

const del = (who: Actor, imageId: string) =>
  as(who, (tx) => deleteProductImage(tx, who, { imageId }));
const reorder = (who: Actor, productId: string, ids: string[]) =>
  as(who, (tx) => reorderProductImages(tx, who, { productId, imageIds: ids }));

// ───────────────────────── fixtures ─────────────────────────

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id, i) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: `Firma ${id}`,
      taxId: String(
        40_000_000 + i * 1_000 + (Number.parseInt(run, 16) % 1_000),
      ),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  const [category] = await owner
    .insert(categories)
    .values({
      parentId: null,
      path: `te_${run}`,
      slug: `te-${run}`,
      name: "Edit",
      depth: 1,
    })
    .returning({ id: categories.id });
  categoryId = category!.id;
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await owner
    .delete(productImages)
    .where(inArray(productImages.supplierOrgId, orgIds));
  await owner.delete(products).where(inArray(products.supplierOrgId, orgIds));
  await owner.execute(
    sql`delete from categories where path = ${`te_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  if (imageIds.length > 0) {
    await owner.execute(
      sql`delete from pgboss.job where name in ('image.purge', 'image.resize') and data->>'imageId' in (${sql.join(
        imageIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
  }
  for (const id of imageIds) {
    for (const key of await objectsOf(id)) await storage.delete(key);
  }
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

// ───────────────────────── deleteProductImage ─────────────────────────

describe("deleteProductImage", () => {
  it("deletes the row and enqueues the purge job with it — and leaves the other images where they are", async () => {
    const { product, ids } = await productWithImages(3);

    const deleted = await del(ownerA, ids[1]!);

    expect(deleted).toEqual({ id: ids[1], productId: product.id });
    expect(await rowExists(ids[1]!)).toBe(false);
    expect(await positionsOf(product.id)).toEqual([
      [ids[0], 0],
      [ids[2], 2], // a gap is fine: the main image is the lowest position
    ]);
    expect(await purgeJobs(ids[1]!)).toEqual([{ imageId: ids[1] }]);
    expect(await purgeJobs(ids[0]!)).toEqual([]);
  });

  it.each(["pending", "ready", "failed"] as const)(
    "an image that is %s can be deleted",
    async (status) => {
      const product = await seedProduct();
      const id = await seedImage(product.id, 0, {
        status,
        width: null,
        height: null,
      });
      await del(ownerA, id);
      expect(await rowExists(id)).toBe(false);
    },
  );

  it("any member of the supplier may delete (not only the owner); the last image of a product may go too", async () => {
    const { ids } = await productWithImages(1);
    await del(memberA, ids[0]!);
    expect(await rowExists(ids[0]!)).toBe(false);
  });

  it("after the main image is deleted, the next image by position is the thumbnail", async () => {
    const { product, ids } = await productWithImages(3);
    await del(ownerA, ids[0]!);
    const main = await as(ownerA, (tx) =>
      listMainImages(tx, ownerA, [product.id]),
    );
    expect(main).toEqual([
      { productId: product.id, imageId: ids[1], alt: null },
    ]);
  });

  it("another supplier's image, a buyer, an unknown id: NotFound; a malformed id: a validation error", async () => {
    const { ids } = await productWithImages(1);
    for (const [who, id] of [
      [ownerB, ids[0]!],
      [buyerActor, ids[0]!],
      [ownerA, randomUUID()],
    ] as const) {
      expect(await failure(del(who, id))).toBeInstanceOf(NotFound);
    }
    expect(await failure(del(ownerA, "not-a-uuid"))).toBeInstanceOf(Validation);
    expect(await rowExists(ids[0]!)).toBe(true);
    expect(await purgeJobs(ids[0]!)).toEqual([]);
  });

  it("an image of an archived product and an image of a suspended supplier: 409, nothing deleted", async () => {
    const archived = await seedProduct({ status: "archived" });
    const archivedImage = await seedImage(archived.id, 0);
    expect(await failure(del(ownerA, archivedImage))).toBeInstanceOf(Conflict);

    const other = await seedProduct({ supplierOrgId: supplierS });
    const suspendedImage = await seedImage(other.id, 0, {
      supplierOrgId: supplierS,
    });
    const error = await failure(del(suspended, suspendedImage));
    expect(error).toBeInstanceOf(Conflict);
    expect(reasonOf(error)).toBe("SUPPLIER_SUSPENDED");

    expect(await rowExists(archivedImage)).toBe(true);
    expect(await rowExists(suspendedImage)).toBe(true);
    expect(await purgeJobs(archivedImage)).toEqual([]);
  });

  it("a rolled-back transaction keeps the row and enqueues nothing", async () => {
    const { ids } = await productWithImages(1);
    await failure(
      as(ownerA, async (tx) => {
        await deleteProductImage(tx, ownerA, { imageId: ids[0]! });
        throw new Error("boom");
      }),
    );
    expect(await rowExists(ids[0]!)).toBe(true);
    expect(await purgeJobs(ids[0]!)).toEqual([]);
  });

  it("does not touch the bucket itself (rule 11): the objects are still there until the purge job runs", async () => {
    const { ids } = await productWithImages(1);
    await del(ownerA, ids[0]!);
    expect(await objectsOf(ids[0]!)).toHaveLength(4);
  });
});

// ───────────────────────── reorderProductImages ─────────────────────────

describe("reorderProductImages", () => {
  it("gives the images the new order, first = main image, and returns it", async () => {
    const { product, ids } = await productWithImages(3);
    const [a, b, c] = ids as [string, string, string];

    const result = await reorder(ownerA, product.id, [c, a, b]);

    expect(result).toEqual([
      { id: c, position: 0 },
      { id: a, position: 1 },
      { id: b, position: 2 },
    ]);
    expect(await orderOf(product.id)).toEqual([c, a, b]);
    const listed = await as(ownerA, (tx) =>
      listProductImages(tx, ownerA, product.id),
    );
    expect(listed.map((i) => i.id)).toEqual([c, a, b]);
  });

  it("works with the maximum of EIGHT images, completely reversed (no free position to park one in)", async () => {
    const { product, ids } = await productWithImages(MAX_PRODUCT_IMAGES);
    const reversed = [...ids].reverse();

    await reorder(ownerA, product.id, reversed);

    expect(await orderOf(product.id)).toEqual(reversed);
    expect((await positionsOf(product.id)).map(([, p]) => p)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  it("swaps two images", async () => {
    const { product, ids } = await productWithImages(2);
    await reorder(ownerA, product.id, [ids[1]!, ids[0]!]);
    expect(await orderOf(product.id)).toEqual([ids[1], ids[0]]);
  });

  it("the same order changes nothing; gaps left by deletes are closed", async () => {
    const product = await seedProduct();
    const x = await seedImage(product.id, 0);
    const y = await seedImage(product.id, 2);
    const z = await seedImage(product.id, 5);

    await reorder(ownerA, product.id, [x, y, z]);

    expect(await positionsOf(product.id)).toEqual([
      [x, 0],
      [y, 1],
      [z, 2],
    ]);
  });

  it("the list must be exactly the product's images: a missing one, a foreign one, a deleted one are 409 IMAGES_CHANGED", async () => {
    const { product, ids } = await productWithImages(3);
    const elsewhere = await productWithImages(1);

    for (const list of [
      [ids[0]!, ids[1]!], // one missing
      [...ids, elsewhere.ids[0]!], // one too many (another product's)
      [ids[0]!, ids[1]!, elsewhere.ids[0]!], // one replaced by a foreign one
      [ids[0]!, ids[1]!, randomUUID()], // an image that does not exist
    ]) {
      const error = await failure(reorder(ownerA, product.id, list));
      expect(error).toBeInstanceOf(Conflict);
      expect(reasonOf(error)).toBe("IMAGES_CHANGED");
    }
    expect(await orderOf(product.id)).toEqual(ids); // untouched
    expect(await orderOf(elsewhere.product.id)).toEqual(elsewhere.ids);
  });

  it("a list that is not a list of ids, is empty, has more than eight entries or repeats one is a validation error", async () => {
    const { product, ids } = await productWithImages(2);
    for (const list of [
      [],
      ["nope", ids[0]!],
      [ids[0]!, ids[0]!],
      Array.from({ length: MAX_PRODUCT_IMAGES + 1 }, () => randomUUID()),
    ]) {
      expect(await failure(reorder(ownerA, product.id, list))).toBeInstanceOf(
        Validation,
      );
    }
    expect(await failure(reorder(ownerA, "not-a-uuid", ids))).toBeInstanceOf(
      Validation,
    );
  });

  it("another supplier's product, an unknown product and a buyer are NotFound", async () => {
    const { product, ids } = await productWithImages(2);
    for (const [who, productId] of [
      [ownerB, product.id],
      [buyerActor, product.id],
      [ownerA, randomUUID()],
    ] as const) {
      expect(await failure(reorder(who, productId, ids))).toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("an archived product and a suspended supplier: 409, order untouched", async () => {
    const archived = await seedProduct({ status: "archived" });
    const a1 = await seedImage(archived.id, 0);
    const a2 = await seedImage(archived.id, 1);
    expect(
      await failure(reorder(ownerA, archived.id, [a2, a1])),
    ).toBeInstanceOf(Conflict);
    expect(await orderOf(archived.id)).toEqual([a1, a2]);

    const { product, ids } = await productWithImages(2, supplierS);
    const error = await failure(
      reorder(suspended, product.id, [ids[1]!, ids[0]!]),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect(reasonOf(error)).toBe("SUPPLIER_SUSPENDED");
    expect(await orderOf(product.id)).toEqual(ids);
  });

  it("a rolled-back transaction restores the order", async () => {
    const { product, ids } = await productWithImages(3);
    await failure(
      as(ownerA, async (tx) => {
        await reorderProductImages(tx, ownerA, {
          productId: product.id,
          imageIds: [...ids].reverse(),
        });
        throw new Error("boom");
      }),
    );
    expect(await orderOf(product.id)).toEqual(ids);
  });

  it("a position that is no longer free at the end (an upload took it meanwhile) is a 409, not a raw database error", async () => {
    const product = await seedProduct();
    const x = await seedImage(product.id, 0);
    const y = await seedImage(product.id, 3);
    // Renumbering moves y to position 1. Between the service's read of the images (which saw two) and its writes,
    // "somebody" uploads an image that takes position 1, in a transaction that commits first — the first statement the
    // service sends after its read (SET CONSTRAINTS … DEFERRED) is the moment.
    let injected = false;
    const error = await failure(
      as(ownerA, async (tx) => {
        const slowed = new Proxy(tx, {
          get(target, property) {
            const value = Reflect.get(target, property, target);
            if (property !== "execute") {
              return typeof value === "function" ? value.bind(target) : value;
            }
            return async (...args: unknown[]) => {
              if (!injected) {
                injected = true;
                await owner.insert(productImages).values({
                  id: randomUUID(),
                  productId: product.id,
                  supplierOrgId: supplierA,
                  position: 1,
                  originalKey: "x",
                  contentType: "image/jpeg",
                  sizeBytes: 1,
                });
              }
              return (value as (...a: unknown[]) => unknown).apply(
                target,
                args,
              );
            };
          },
        });
        return reorderProductImages(slowed, ownerA, {
          productId: product.id,
          imageIds: [x, y],
        });
      }),
    );
    expect(injected).toBe(true); // the clash really happened AFTER the set check, not before it
    expect(error).toBeInstanceOf(Conflict);
    expect(reasonOf(error)).toBe("IMAGES_CHANGED");
    await owner
      .delete(productImages)
      .where(eq(productImages.productId, product.id));
  });
});

describe("the uniqueness of (product, position) in the database", () => {
  it("is a DEFERRABLE constraint that is checked immediately unless a statement defers it", async () => {
    const res = await owner.execute<{
      condeferrable: boolean;
      condeferred: boolean;
    }>(
      sql`select condeferrable, condeferred from pg_constraint where conname = 'product_images_product_position_uq'`,
    );
    expect(res.rows).toEqual([{ condeferrable: true, condeferred: false }]);
  });

  it("still refuses a second image at a taken position at once, with the constraint's name (what addProductImage relies on)", async () => {
    const product = await seedProduct();
    await seedImage(product.id, 0);
    const error = await failure(seedImage(product.id, 0));
    expect(
      (error as { cause?: { code?: string; constraint?: string } }).cause,
    ).toMatchObject({
      code: "23505",
      constraint: "product_images_product_position_uq",
    });
  });
});

// ───────────────────────── image.purge ─────────────────────────

describe("processImagePurge", () => {
  it("removes the original and the three sizes of an image whose row is gone — and nothing of another image", async () => {
    const { ids } = await productWithImages(2);
    await del(ownerA, ids[0]!);
    expect(await objectsOf(ids[0]!)).toHaveLength(4);

    await processImagePurge({ imageId: ids[0]! });

    expect(await objectsOf(ids[0]!)).toEqual([]);
    expect(await objectsOf(ids[1]!)).toHaveLength(4); // the other image is untouched
  });

  it("is safe to run twice, and objects that are already gone are not an error", async () => {
    const { ids } = await productWithImages(1);
    await del(ownerA, ids[0]!);
    await storage.delete(productOriginalKey(ids[0]!));

    await processImagePurge({ imageId: ids[0]! });
    await expect(
      processImagePurge({ imageId: ids[0]! }),
    ).resolves.toBeUndefined();
    expect(await objectsOf(ids[0]!)).toEqual([]);
  });

  it("does NOTHING for an image whose row still exists — a forged or stale payload cannot delete a live image", async () => {
    const { ids } = await productWithImages(1);
    await processImagePurge({ imageId: ids[0]! });
    expect(await objectsOf(ids[0]!)).toHaveLength(4);
    expect(await rowExists(ids[0]!)).toBe(true);
  });

  it("an id that never existed ends quietly", async () => {
    await expect(
      processImagePurge({ imageId: randomUUID() }),
    ).resolves.toBeUndefined();
  });
});

// ───────────────────────── delete vs. a resize job that is still working ─────────────────────────

describe("an image deleted while its resize job is working", () => {
  const photo = () =>
    sharp({
      create: {
        width: 900,
        height: 600,
        channels: 3,
        background: { r: 30, g: 120, b: 200 },
      },
    })
      .jpeg()
      .toBuffer();

  async function pendingImage() {
    const product = await seedProduct();
    const id = await seedImage(product.id, 0, {
      withSizes: false,
      status: "pending",
      width: null,
      height: null,
    });
    await storage.put(productOriginalKey(id), await photo(), {
      contentType: "image/jpeg",
    });
    return id;
  }

  it("the purge job ran BEFORE the sizes were written: the resize job removes its own sizes, nothing is left behind", async () => {
    const id = await pendingImage();
    const realPut = storage.put;
    let first = true;
    vi.spyOn(storage, "put").mockImplementation(async (...args) => {
      if (first) {
        first = false;
        // The supplier deletes the image, and the purge job runs, while the resize job is about to write.
        await owner.delete(productImages).where(eq(productImages.id, id));
        await processImagePurge({ imageId: id });
      }
      return realPut(...args);
    });

    await processImageResize({ imageId: id });

    expect(await objectsOf(id)).toEqual([]);
  });

  it("the purge job runs AFTER the resize job: it removes everything, sizes included", async () => {
    const id = await pendingImage();
    const realPut = storage.put;
    let first = true;
    vi.spyOn(storage, "put").mockImplementation(async (...args) => {
      if (first) {
        first = false;
        await owner.delete(productImages).where(eq(productImages.id, id)); // deleted, purge not yet run
      }
      return realPut(...args);
    });

    await processImageResize({ imageId: id });
    // The resize job noticed and removed the sizes; the original is for the purge job.
    expect(await objectsOf(id)).toEqual([productOriginalKey(id)]);

    await processImagePurge({ imageId: id });
    expect(await objectsOf(id)).toEqual([]);
  });

  it("an image that is NOT deleted is still marked ready with its three sizes (the cleanup is not triggered)", async () => {
    const id = await pendingImage();
    await processImageResize({ imageId: id });
    expect(
      (
        await owner.select().from(productImages).where(eq(productImages.id, id))
      )[0],
    ).toMatchObject({
      status: "ready",
      width: 900,
      height: 600,
    });
    expect(await objectsOf(id)).toHaveLength(4);
  });
});
