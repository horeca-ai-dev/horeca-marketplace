/**
 * Dummy images for the demo products (D10-A4) — through the storage module and the image job, like an upload.
 *
 * Per seed product that is not archived and has NO image at all, the same steps as the upload handler
 * (src/server/http/product-image-upload.ts), as the supplier's owner:
 *
 *   1. store the generated PNG (dummy-images.ts) as the original in the bucket ← external call, outside any transaction
 *   2. ONE transaction: `addProductImage` — the checks, the `pending` row and the `image.resize` job (rule 11)
 *   3. if 2 fails, delete the object from 1 (best effort), then fail the seed
 *
 * The seed does NOT resize: the running worker picks up the `image.resize` jobs and writes the three WebP sizes. If no
 * worker is running, the jobs wait in the queue and the screens show the "no image" placeholder meanwhile.
 *
 * Idempotent: a product that has any image (pending, ready or failed) is left alone, so a second run stores nothing
 * and enqueues nothing. The one exception, accepted (D10-A4): a product whose images a supplier deleted ALL of gets a
 * dummy image again on the next run — there is no column that remembers it once had one.
 * Archived products are skipped: `addProductImage` refuses them (409), and nobody sees them.
 *
 * Garage must be reachable: `storage.ping()` first, so a missing bucket or key ends the seed with one clear error
 * before anything is stored. Everything the seed committed before this step stays; the next run continues.
 *
 * REAL images (issue 313): a seed product with a file in `realImages` (image-files.ts — checked like an upload) gets
 * that file instead, by the same steps. `planRealImage` decides: no image → attach it; it already has this file →
 * nothing (a repeated run); only the seed's own dummy → the dummy is deleted (`deleteProductImage`, which enqueues
 * `image.purge`) and the file added IN ONE TRANSACTION, so servers seeded with dummies get the real images without a
 * reset; anything else is a supplier's image and is left alone (logged).
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  MAX_IMAGE_ALT_LENGTH,
  type ImageContentType,
} from "@/lib/schemas/product-image";
import type { Actor } from "@/server/domain/actor";
import {
  addProductImage,
  deleteProductImage,
  listProductImages,
} from "@/server/domain/product-images";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import { productOriginalKey } from "@/server/storage/keys";
import type { Db } from "../client";
import { productImages } from "../schema";
import { withTx } from "../tx";
import { DEMO_ORGS } from "./demo-data";
import { dummyImagePng } from "./dummy-images";
import {
  planRealImage,
  readImageFile,
  type ExistingImage,
  type ImageFile,
} from "./image-files";
import { DEMO_PRODUCTS, type ProductSeed } from "./product-data";
import { ownProducts, supplierOwnerActor } from "./products";

const log = getLogger("seed-images");

export type ProductImageSeedResult = {
  /** New images on products that had none (dummies and real files). */
  imagesAttached: number;
  /** Seed dummies swapped for a real file (issue 313). */
  dummyImagesReplaced: number;
};

/**
 * Like an upload: the bytes into the bucket first (outside any transaction), then ONE transaction with the row and
 * the resize job — and, when replacing, the deletion of the dummy. If the transaction fails, the object is deleted.
 */
async function storeImage(
  actor: Actor,
  input: {
    productId: string;
    bytes: Buffer;
    contentType: ImageContentType;
    alt: string;
    replaceImageId?: string;
  },
): Promise<void> {
  const imageId = randomUUID();
  const key = productOriginalKey(imageId);
  await storage.put(key, input.bytes, { contentType: input.contentType });
  try {
    await withTx(actor, async (tx) => {
      if (input.replaceImageId) {
        await deleteProductImage(tx, actor, { imageId: input.replaceImageId });
      }
      await addProductImage(tx, actor, {
        productId: input.productId,
        imageId,
        contentType: input.contentType,
        sizeBytes: input.bytes.length,
        alt: input.alt,
      });
    });
  } catch (error) {
    await storage.delete(key).catch((cleanupError: unknown) => {
      log.error(
        { err: cleanupError, imageId },
        "could not delete the object of a failed seed image",
      );
    });
    throw error;
  }
}

/** Type and size of a product's images, as the supplier (RLS) — what planRealImage compares. */
async function existingImages(
  actor: Actor,
  productId: string,
): Promise<ExistingImage[]> {
  return withTx(actor, (tx) =>
    tx
      .select({
        id: productImages.id,
        contentType: productImages.contentType,
        sizeBytes: productImages.sizeBytes,
      })
      .from(productImages)
      .where(eq(productImages.productId, productId)),
  );
}

/**
 * `realImages`: SKU → a checked image file (issue 313). A seed product without one gets the dummy, as before.
 */
export async function seedProductImages(
  owner: Db,
  data: Record<string, ProductSeed[]> = DEMO_PRODUCTS,
  realImages: ReadonlyMap<string, ImageFile> = new Map(),
): Promise<ProductImageSeedResult> {
  await storage.ping();

  /** One PNG per leaf category, made once per run. */
  const pngs = new Map<string, Buffer>();
  const pngOf = async (category: string) => {
    let png = pngs.get(category);
    if (!png) {
      png = await dummyImagePng(category);
      pngs.set(category, png);
    }
    return png;
  };

  const result: ProductImageSeedResult = {
    imagesAttached: 0,
    dummyImagesReplaced: 0,
  };
  for (const org of DEMO_ORGS) {
    const seeds = data[org.key];
    if (org.type !== "supplier" || !seeds) continue;
    const categoryBySku = new Map(seeds.map((p) => [p.sku, p.category]));

    const actor = await supplierOwnerActor(owner, org.key);
    for (const product of await ownProducts(actor)) {
      const category = categoryBySku.get(product.sku);
      // Only the seed's own products, never one a supplier added; never an archived one.
      if (!category || product.status === "archived") continue;
      const alt = product.name.slice(0, MAX_IMAGE_ALT_LENGTH);

      const file = realImages.get(product.sku);
      if (file) {
        const plan = planRealImage(
          await existingImages(actor, product.id),
          file,
          (await pngOf(category)).length,
        );
        if (plan.action === "done") continue;
        if (plan.action === "leave") {
          log.info(
            { sku: product.sku },
            "real seed image not used: the product has other images",
          );
          continue;
        }
        await storeImage(actor, {
          productId: product.id,
          bytes: await readImageFile(file),
          contentType: file.contentType,
          alt,
          ...(plan.action === "replaceDummy" && {
            replaceImageId: plan.dummyImageId,
          }),
        });
        if (plan.action === "replaceDummy") result.dummyImagesReplaced += 1;
        else result.imagesAttached += 1;
        continue;
      }

      const images = await withTx(actor, (tx) =>
        listProductImages(tx, actor, product.id),
      );
      if (images.length > 0) continue;
      await storeImage(actor, {
        productId: product.id,
        bytes: await pngOf(category),
        contentType: "image/png",
        alt,
      });
      result.imagesAttached += 1;
    }
  }
  return result;
}
