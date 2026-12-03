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
 */
import { randomUUID } from "node:crypto";
import { MAX_IMAGE_ALT_LENGTH } from "@/lib/schemas/product-image";
import {
  addProductImage,
  listProductImages,
} from "@/server/domain/product-images";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import { productOriginalKey } from "@/server/storage/keys";
import type { Db } from "../client";
import { withTx } from "../tx";
import { DEMO_ORGS } from "./demo-data";
import { dummyImagePng } from "./dummy-images";
import { DEMO_PRODUCTS, type ProductSeed } from "./product-data";
import { ownProducts, supplierOwnerActor } from "./products";

const log = getLogger("seed-images");

export type ProductImageSeedResult = {
  imagesAttached: number;
};

export async function seedProductImages(
  owner: Db,
  data: Record<string, ProductSeed[]> = DEMO_PRODUCTS,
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

  let imagesAttached = 0;
  for (const org of DEMO_ORGS) {
    const seeds = data[org.key];
    if (org.type !== "supplier" || !seeds) continue;
    const categoryBySku = new Map(seeds.map((p) => [p.sku, p.category]));

    const actor = await supplierOwnerActor(owner, org.key);
    for (const product of await ownProducts(actor)) {
      const category = categoryBySku.get(product.sku);
      // Only the seed's own products, never one a supplier added; never an archived one.
      if (!category || product.status === "archived") continue;

      const images = await withTx(actor, (tx) =>
        listProductImages(tx, actor, product.id),
      );
      if (images.length > 0) continue;

      const png = await pngOf(category);
      const imageId = randomUUID();
      const key = productOriginalKey(imageId);
      await storage.put(key, png, { contentType: "image/png" });
      try {
        await withTx(actor, (tx) =>
          addProductImage(tx, actor, {
            productId: product.id,
            imageId,
            contentType: "image/png",
            sizeBytes: png.length,
            alt: product.name.slice(0, MAX_IMAGE_ALT_LENGTH),
          }),
        );
      } catch (error) {
        await storage.delete(key).catch((cleanupError: unknown) => {
          log.error(
            { err: cleanupError, imageId },
            "could not delete the object of a failed seed image",
          );
        });
        throw error;
      }
      imagesAttached += 1;
    }
  }
  return { imagesAttached };
}
