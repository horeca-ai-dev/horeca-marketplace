/**
 * The product image upload, step by step (D6-B0). The route file only resolves the session and calls this, so
 * the whole flow can be tested without Next.js.
 *
 *   1. policy check — before a single byte of the body is read
 *   2. read the body, counting bytes (never more than the limit + the multipart envelope)
 *   3. the `file` field: its size, then its TYPE FROM ITS FIRST BYTES (the header and the name are ignored)
 *   4. store the original in the bucket under a random key  ← external call, outside any transaction (rule 11)
 *   5. ONE transaction: checks + `product_images` row + `image.resize` job (addProductImage)
 *   6. if step 5 fails, delete the object from step 4 (best effort)
 *
 * A crash between 4 and 5 leaves an orphaned object (never a row without bytes). Nothing sweeps those yet —
 * README → "Known limitations".
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  MAX_IMAGE_BYTES,
  type ImageContentType,
} from "@/lib/schemas/product-image";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";
import { addProductImage } from "@/server/domain/product-images";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import { sniffImageType } from "@/server/storage/image-type";
import { productOriginalKey } from "@/server/storage/keys";
import { BodyTooLarge, readBodyLimited } from "./read-body-limited";
import { problem } from "./problem";

const log = getLogger("product-image-upload");

/** Room for the multipart boundaries and the small `alt` field around a 5 MB file. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export type UploadDeps = {
  /** Tests pass a fixed id to look for the stored object afterwards. */
  newImageId?: () => string;
};

export async function handleProductImageUpload(
  request: Request,
  actor: Actor,
  productId: string,
  deps: UploadDeps = {},
): Promise<Response> {
  // 1. Who may upload — and a malformed id in the URL is simply "no such product" (404), not a database error.
  assertCan(actor, "productImage.upload");
  if (!z.uuid().safeParse(productId).success) throw new NotFound();

  // 2. The body.
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return problem(
      422,
      "VALIDATION",
      "Send the image as multipart/form-data.",
      {
        fieldErrors: { file: ["Choose an image file."] },
      },
    );
  }
  let form: FormData;
  try {
    const body = await readBodyLimited(
      request,
      MAX_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES,
    );
    form = await new Response(new Uint8Array(body), {
      headers: { "content-type": contentType },
    }).formData();
  } catch (error) {
    if (error instanceof BodyTooLarge) return tooLarge();
    return problem(422, "VALIDATION", "The upload could not be read.", {
      fieldErrors: { file: ["Choose an image file."] },
    });
  }

  // 3. The file.
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return problem(422, "VALIDATION", "Choose an image file.", {
      fieldErrors: { file: ["Choose an image file."] },
    });
  }
  if (file.size > MAX_IMAGE_BYTES) return tooLarge();
  const bytes = Buffer.from(await file.arrayBuffer());
  const imageType: ImageContentType | null = sniffImageType(bytes);
  if (!imageType) {
    return problem(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Only JPEG, PNG and WebP images are accepted.",
    );
  }
  const altField = form.get("alt");
  const alt = typeof altField === "string" ? altField : null;

  // 4. The bytes first.
  const imageId = (deps.newImageId ?? randomUUID)();
  const key = productOriginalKey(imageId);
  await storage.put(key, bytes, { contentType: imageType });

  // 5. Then the row and the job, together.
  let image;
  try {
    image = await withTx(actor, (tx) =>
      addProductImage(tx, actor, {
        productId,
        imageId,
        contentType: imageType,
        sizeBytes: bytes.length,
        alt,
      }),
    );
  } catch (error) {
    // 6. No row, so no use for the object.
    await storage.delete(key).catch((cleanupError: unknown) => {
      log.error(
        { err: cleanupError, imageId },
        "could not delete the object of a failed upload",
      );
    });
    throw error;
  }

  log.info(
    { imageId, productId, orgId: actor.orgId, sizeBytes: bytes.length },
    "product image uploaded",
  );
  return Response.json(
    {
      id: image.id,
      position: image.position,
      status: image.status,
      contentType: image.contentType,
      sizeBytes: image.sizeBytes,
      alt: image.alt,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

function tooLarge(): Response {
  return problem(413, "PAYLOAD_TOO_LARGE", "The image must be at most 5 MB.");
}
