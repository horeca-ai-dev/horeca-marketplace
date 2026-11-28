/**
 * The `image.resize` processor (D6-B1): one uploaded original → three WebP sizes (320 / 640 / 1280 px).
 *
 * Runs in the worker, acts for nobody (`withSystemTx`). The payload is only an image id and is untrusted: the row is
 * re-read first. Steps — and why they are in this order (rule 11: no storage call inside a transaction):
 *
 *   1. read the row (short transaction); gone → nothing to do; already `ready` → nothing to do (idempotent)
 *   2. read the original from the bucket; resize with sharp; write the three sizes to the bucket
 *   3. mark the row `ready` with the original's width and height (short transaction)
 *
 * Two kinds of failure:
 *   - the file cannot be used (missing original, not decodable, over the pixel limit): the same input will fail
 *     again, so the row becomes `failed` and the job ENDS normally — no retries;
 *   - anything else (the storage is down, the database blinks): the job throws and pg-boss retries. When the last
 *     attempt fails too, the row becomes `failed` so the supplier does not see "pending" forever.
 *
 * Running it twice is safe: the keys are fixed (`products/<id>/<width>.webp`), a second run overwrites with the
 * same bytes — and a `ready` row is not touched at all.
 *
 * Small originals are NOT enlarged: a 400 px image gives 320 px and then two files that are 400 px wide. The row's
 * `width` / `height` (the original's, after the EXIF rotation) tell the UI the real size. sharp strips EXIF / GPS.
 */
import { eq } from "drizzle-orm";
import { buffer } from "node:stream/consumers";
import sharp from "sharp";
import { productImages } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import {
  IMAGE_WIDTHS,
  productImageKey,
  type ImageWidth,
} from "@/server/storage/keys";
import type { Payload } from "./queues";

const log = getLogger("image-resize");

/** A decoded 40-megapixel image is ~160 MB of RGBA; the worker has 768 MB and also renders PDFs (≈ 460 MB). */
export const MAX_INPUT_PIXELS = 40_000_000;
const WEBP_QUALITY = 80;

// One image at a time, no libvips cache between images: this process shares its memory with the PDF render.
sharp.concurrency(1);
sharp.cache(false);

/** The original is missing or sharp cannot read it: retrying would fail the same way. */
class UnusableImage extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UnusableImage";
  }
}

export type ResizeOptions = {
  /** True on the last pg-boss attempt: a failure then marks the row `failed` before it is rethrown. */
  isLastAttempt?: boolean;
};

export async function processImageResize(
  data: Payload<"image.resize">,
  { isLastAttempt = false }: ResizeOptions = {},
): Promise<void> {
  const [image] = await withSystemTx((tx) =>
    tx
      .select({
        id: productImages.id,
        originalKey: productImages.originalKey,
        status: productImages.status,
      })
      .from(productImages)
      .where(eq(productImages.id, data.imageId)),
  );
  if (!image) {
    log.warn({ imageId: data.imageId }, "image row is gone; nothing to resize");
    return;
  }
  if (image.status === "ready") return;

  try {
    const original = await storage.get(image.originalKey);
    if (!original)
      throw new UnusableImage("The original is not in the bucket.");
    const input = await buffer(original.body);

    const { sizes, width, height } = await render(input);
    for (const { targetWidth, bytes } of sizes) {
      await storage.put(productImageKey(image.id, targetWidth), bytes, {
        contentType: "image/webp",
      });
    }
    const marked = await withSystemTx((tx) =>
      tx
        .update(productImages)
        .set({ status: "ready", width, height })
        .where(eq(productImages.id, image.id))
        .returning({ id: productImages.id }),
    );
    if (marked.length === 0) {
      // The supplier deleted the image while this job was working (D6-B4). The purge job may have run BEFORE the sizes
      // were written, so whoever finishes last cleans up: these three objects would be orphans.
      for (const { targetWidth } of sizes) {
        await storage.delete(productImageKey(image.id, targetWidth));
      }
      log.info(
        { imageId: image.id },
        "image was deleted meanwhile; sizes removed",
      );
      return;
    }
    log.info({ imageId: image.id, width, height }, "image sizes written");
  } catch (error) {
    if (error instanceof UnusableImage) {
      log.warn(
        { imageId: image.id, reason: error.message },
        "image cannot be used; marked failed, no retry",
      );
      await markFailed(image.id);
      return;
    }
    if (isLastAttempt) {
      log.error(
        { err: error, imageId: image.id },
        "last attempt failed; marked failed",
      );
      await markFailed(image.id).catch((markError: unknown) =>
        log.error(
          { err: markError, imageId: image.id },
          "could not mark failed",
        ),
      );
    }
    throw error;
  }
}

function markFailed(imageId: string) {
  return withSystemTx((tx) =>
    tx
      .update(productImages)
      .set({ status: "failed" })
      .where(eq(productImages.id, imageId)),
  );
}

/**
 * The three sizes, one after another (never three decodes at once). Every error sharp raises on the input — an
 * unsupported or damaged file, more pixels than the limit — is the file's fault, not a passing problem.
 */
async function render(input: Buffer) {
  try {
    const open = () =>
      sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });

    const meta = await open().metadata();
    if (!meta.width || !meta.height) {
      throw new Error("The image has no size.");
    }
    // EXIF orientations 5–8 turn the picture by 90°: width and height swap.
    const turned = (meta.orientation ?? 1) >= 5;
    const width = turned ? meta.height : meta.width;
    const height = turned ? meta.width : meta.height;

    const sizes: { targetWidth: ImageWidth; bytes: Buffer }[] = [];
    for (const targetWidth of IMAGE_WIDTHS) {
      const bytes = await open()
        .rotate() // applies the EXIF orientation, then the metadata is dropped
        .resize({ width: targetWidth, withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer();
      sizes.push({ targetWidth, bytes });
    }
    return { sizes, width, height };
  } catch (error) {
    throw new UnusableImage("sharp could not process the file.", {
      cause: error,
    });
  }
}
