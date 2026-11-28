/**
 * The `image.purge` processor (D6-B4): removes the stored objects of an image whose row was deleted — the original and
 * the three sizes, everything under `products/<image id>/`.
 *
 * `deleteProductImage` enqueues it in the SAME transaction that deletes the row, so it exists exactly when the delete
 * committed. The payload is only an id and is untrusted (rule 11: `horeca_app` may enqueue any job): the one thing this
 * processor insists on is that the row is really GONE. A forged or stale payload naming a live image changes nothing.
 *
 * Idempotent: objects that are already gone are not an error, and running it twice does nothing the second time. A
 * resize job that was still working on the image removes what it wrote itself (image-resize.ts), so it does not matter
 * which of the two finishes last.
 */
import { eq } from "drizzle-orm";
import { productImages } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import { productImagePrefix } from "@/server/storage/keys";
import type { Payload } from "./queues";

const log = getLogger("image-purge");

export async function processImagePurge(
  data: Payload<"image.purge">,
): Promise<void> {
  const [row] = await withSystemTx((tx) =>
    tx
      .select({ id: productImages.id })
      .from(productImages)
      .where(eq(productImages.id, data.imageId)),
  );
  if (row) {
    log.warn(
      { imageId: data.imageId },
      "image row still exists; its objects are not purged",
    );
    return;
  }

  // An image has an original and three sizes: far below the default page of a listing.
  const { objects } = await storage.list(productImagePrefix(data.imageId));
  for (const object of objects) await storage.delete(object.key);
  log.info(
    { imageId: data.imageId, objects: objects.length },
    "image objects purged",
  );
}
