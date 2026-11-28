/**
 * Serving a product image size from the bucket (D6-B1; CLAUDE.md rule 5 "media serving, login required").
 *
 *   GET /media/products/<image id>/<320|640|1280>.webp
 *
 * Who may see an image is decided by the database, not by this file: `getReadyProductImage` reads the row under the
 * actor's RLS context, which shows an image exactly when its product is visible to that actor. A pending or failed
 * image, a width that does not exist, the original, another organization's draft: all the same 404. The bucket
 * never sees a request that did not pass this check — Garage is internal and has no public address.
 *
 * The body is streamed, not buffered. Every size has its own key that is never rewritten for a different picture,
 * so the browser may keep it for a year — `private` keeps shared caches (the proxy) out of it.
 */
import { Readable } from "node:stream";
import { z } from "zod";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { getReadyProductImage } from "@/server/domain/product-images";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import { IMAGE_WIDTHS, productImageKey } from "@/server/storage/keys";

const log = getLogger("product-media");

export async function handleProductMedia(
  actor: Actor,
  imageId: string,
  file: string,
): Promise<Response> {
  // Only the three sizes, spelled exactly `320.webp` — no `original`, no `0320.webp`, no `320.webp/x`.
  const width = IMAGE_WIDTHS.find((w) => file === `${w}.webp`);
  if (!width || !z.uuid().safeParse(imageId).success) throw new NotFound();

  const image = await withTx(actor, (tx) =>
    getReadyProductImage(tx, actor, imageId),
  );

  const object = await storage.get(productImageKey(image.id, width));
  if (!object) {
    // The row says `ready`, so the file should be there: that is our problem, not the visitor's.
    log.error(
      { imageId: image.id, width },
      "ready image is missing in the bucket",
    );
    throw new NotFound();
  }
  return new Response(Readable.toWeb(object.body) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(object.size),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
