/**
 * Product images for the demo seed (issue 313): each scraped product's own image, downloaded through the polite
 * client (robots.txt, rate limit, User-Agent — client.ts) into `<out>/images/<source>-<sourceId>.<jpg|png|webp>`.
 *
 * The same two rules as the app's upload: the TYPE comes from the first bytes (never the URL or the header), and an
 * image is at most 5 MB. Anything else is logged and not saved; the seed then does not seed that product.
 * An image already on disk is not requested again, so a repeated run only fetches what is missing.
 *
 * The signature check repeats src/server/storage/image-type.ts on purpose: the scraper imports nothing from src/.
 * The seed checks every file again with the app's own function.
 */
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PoliteClient } from "./client";
import type { Log, ScrapedProduct } from "./types";

/** The app's limit (src/lib/schemas/product-image.ts → MAX_IMAGE_BYTES). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type Extension = "jpg" | "png" | "webp";

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length &&
  signature.every((byte, i) => bytes[offset + i] === byte);

/** JPEG, PNG or WebP by the magic bytes — the extension to save it under — or null. */
export function imageExtension(bytes: Uint8Array): Extension | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "png";
  }
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "webp";
  }
  return null;
}

/** The file name without extension; the seed looks images up by the same key. */
export const imageBaseName = (p: Pick<ScrapedProduct, "source" | "sourceId">) =>
  `${p.source}-${p.sourceId}`;

export type ImageDownloadResult = {
  saved: number;
  /** Already on disk: not requested. */
  existing: number;
  skipped: { url: string; reason: string }[];
};

export async function downloadImages(
  products: readonly ScrapedProduct[],
  options: { client: PoliteClient; dir: string; log: Log },
): Promise<ImageDownloadResult> {
  const { client, dir, log } = options;
  const onDisk = new Set(
    (await readdir(dir)).map((name) => name.replace(/\.[^.]*$/, "")),
  );
  const result: ImageDownloadResult = { saved: 0, existing: 0, skipped: [] };

  for (const product of products) {
    const base = imageBaseName(product);
    if (onDisk.has(base)) {
      result.existing += 1;
      continue;
    }
    const url = product.imageUrl;
    const skip = (reason: string) => {
      log(`skip image of ${base}: ${reason}`);
      result.skipped.push({ url: url ?? "(none)", reason });
    };
    if (!url) {
      skip("no image URL");
      continue;
    }
    const got = await client.getImage(url, MAX_IMAGE_BYTES);
    if (!got.ok) {
      skip(got.reason);
      continue;
    }
    const extension = imageExtension(got.bytes);
    if (!extension) {
      skip("not a JPEG, PNG or WebP image");
      continue;
    }
    await writeFile(path.join(dir, `${base}.${extension}`), got.bytes);
    onDisk.add(base);
    result.saved += 1;
  }
  return result;
}
