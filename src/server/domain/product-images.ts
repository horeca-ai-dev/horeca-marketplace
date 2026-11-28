/**
 * Product image service (D6-B0; matrix: productImage.upload).
 *
 * Records one uploaded image of an own product. The bytes are ALREADY in the bucket when this runs: the upload
 * handler stores the original first (an external call, never inside a transaction — rule 11) and only then opens
 * the transaction that calls this. Here, inside that one transaction:
 *   - the product is the actor's own (another supplier's product → NotFound, RLS agrees)
 *   - the product is not archived, and the supplier is not suspended (409)
 *   - there is a free position (0..7, so at most 8 images — also guaranteed by the table's CHECK and unique index)
 *   - the `product_images` row is inserted as `pending` and the `image.resize` job is enqueued (rule 11): they
 *     exist together or not at all
 *
 * If this throws, the handler deletes the object it stored; nothing here touches the bucket.
 * Not here: deleting and reordering images (their own tasks), the resize itself (D6-B1).
 *
 * Reads for the supplier's own screens (D6-A2; under `product.list` — supplier members, own products only):
 * `listProductImages` (the edit page: every image with its status) and `listMainImages` (the product table:
 * one thumbnail per row). Both return what the screens draw — never the object key.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  addProductImageSchema,
  MAX_PRODUCT_IMAGES,
  type AddProductImageInput,
} from "@/lib/schemas/product-image";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import { productImages, products } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { getLogger } from "@/server/logger";
import { productOriginalKey } from "@/server/storage/keys";
import type { Actor } from "./actor";
import { Conflict, NotFound } from "./errors";
import { assertCan } from "./policy";
import { assertSupplierNotSuspended } from "./products";
import { parseInput } from "./validation";

const log = getLogger("product-images");

export type ProductImageRecord = typeof productImages.$inferSelect;

const POSITION_UNIQUE = "product_images_product_position_uq";

export async function addProductImage(
  tx: Tx,
  actor: Actor,
  rawInput: AddProductImageInput,
): Promise<ProductImageRecord> {
  assertCan(actor, "productImage.upload");
  const input = parseInput(addProductImageSchema, rawInput);

  const [product] = await tx
    .select({ status: products.status })
    .from(products)
    .where(
      and(
        eq(products.id, input.productId),
        eq(products.supplierOrgId, actor.orgId),
      ),
    );
  if (!product) throw new NotFound();
  if (product.status === "archived") {
    throw new Conflict("An archived product cannot get new images.");
  }
  await assertSupplierNotSuspended(tx, actor);

  const taken = await tx
    .select({ position: productImages.position })
    .from(productImages)
    .where(
      and(
        eq(productImages.productId, input.productId),
        eq(productImages.supplierOrgId, actor.orgId),
      ),
    );
  const used = new Set(taken.map((row) => row.position));
  let position = 0;
  while (used.has(position)) position += 1;
  if (position >= MAX_PRODUCT_IMAGES) {
    throw new Conflict(
      `A product can have at most ${MAX_PRODUCT_IMAGES} images.`,
    );
  }

  let created: ProductImageRecord;
  try {
    // Every column named explicitly — never spread input into an insert (rule 13).
    const [row] = await tx
      .insert(productImages)
      .values({
        id: input.imageId,
        productId: input.productId,
        supplierOrgId: actor.orgId,
        position,
        alt: input.alt ?? null,
        originalKey: productOriginalKey(input.imageId),
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        status: "pending",
      })
      .returning();
    created = row!;
  } catch (error) {
    // Two uploads took the same free position at the same moment: the unique index lets one of them through.
    if (isUniqueViolation(error, POSITION_UNIQUE)) {
      throw new Conflict(
        "Another image was added at the same time. Please try again.",
      );
    }
    throw error;
  }

  await enqueue(tx, "image.resize", { imageId: created.id });
  return created;
}

/**
 * For the media route: the image whose sizes may be served to this actor. RLS shows an image exactly when its
 * product is visible (own products in any status, others' only when active and approved), and only a `ready`
 * image has its three sizes in the bucket. Anything else is NotFound.
 */
export async function getReadyProductImage(
  tx: Tx,
  actor: Actor,
  imageId: string,
): Promise<{ id: string }> {
  assertCan(actor, "product.view");
  const rows = warnIfEmptyRead(
    log,
    actor,
    "productImages.get",
    await tx
      .select({ id: productImages.id, status: productImages.status })
      .from(productImages)
      .where(eq(productImages.id, imageId)),
  );
  const [image] = rows;
  if (!image || image.status !== "ready") throw new NotFound();
  return { id: image.id };
}

/** One image as the supplier's screens draw it. `width` / `height` are the original's, set once it is `ready`. */
export type ProductImageView = Pick<
  ProductImageRecord,
  "id" | "position" | "alt" | "status" | "width" | "height"
>;

/**
 * Every image of an OWN product, main image first, whatever its status (the edit page shows "processing" and
 * "failed" too). Another supplier's product or a missing one is NotFound — never reveal that it exists.
 */
export async function listProductImages(
  tx: Tx,
  actor: Actor,
  rawProductId: string,
): Promise<ProductImageView[]> {
  assertCan(actor, "product.list");
  const productId = parseInput(z.uuid(), rawProductId);
  const [product] = await tx
    .select({ id: products.id })
    .from(products)
    .where(
      and(eq(products.id, productId), eq(products.supplierOrgId, actor.orgId)),
    );
  if (!product) throw new NotFound();

  return tx
    .select({
      id: productImages.id,
      position: productImages.position,
      alt: productImages.alt,
      status: productImages.status,
      width: productImages.width,
      height: productImages.height,
    })
    .from(productImages)
    .where(
      and(
        eq(productImages.productId, productId),
        eq(productImages.supplierOrgId, actor.orgId),
      ),
    )
    .orderBy(asc(productImages.position));
}

/** As many ids as one page of the product list can hold (`listProductsSchema.pageSize`). */
const mainImagesInput = z.array(z.uuid()).max(100);

/**
 * The thumbnail of each of the given OWN products: its first image (lowest position) that is `ready` — a
 * pending or failed one has no sizes in the bucket to show. Products without such an image, and ids that are
 * not the actor's products, are simply missing from the result.
 */
export async function listMainImages(
  tx: Tx,
  actor: Actor,
  rawProductIds: readonly string[],
): Promise<{ productId: string; imageId: string; alt: string | null }[]> {
  assertCan(actor, "product.list");
  const productIds = parseInput(mainImagesInput, [...rawProductIds]);
  if (productIds.length === 0) return [];
  // DISTINCT ON keeps the first row of each product in the ORDER BY: the lowest position.
  return tx
    .selectDistinctOn([productImages.productId], {
      productId: productImages.productId,
      imageId: productImages.id,
      alt: productImages.alt,
    })
    .from(productImages)
    .where(
      and(
        eq(productImages.supplierOrgId, actor.orgId),
        inArray(productImages.productId, productIds),
        eq(productImages.status, "ready"),
      ),
    )
    .orderBy(asc(productImages.productId), asc(productImages.position));
}

/** Postgres unique_violation (23505) on the given constraint; Drizzle wraps the driver error in `cause`. */
function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (
    error as { cause?: { code?: string; constraint?: string } } | null
  )?.cause;
  return cause?.code === "23505" && cause.constraint === constraint;
}
