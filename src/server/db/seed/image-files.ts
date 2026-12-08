/**
 * Real product images for the seed (issue 313): image files from a private directory (never committed), checked with
 * the SAME rules as an upload (src/server/http/product-image-upload.ts) — the type from the first bytes
 * (`sniffImageType`; the file name's extension only says which files to look at) and at most `MAX_IMAGE_BYTES`.
 *
 * Two directories use this:
 *   - `SEED_SCRAPED_DIR/images/<source>-<sourceId>.<ext>` — written by the scraper (`tools/scraper/images.ts`)
 *   - `SEED_IMAGES_DIR/<SKU>.<ext>` — any seed product by its SKU (generated products: added by hand)
 *
 * A file that breaks a rule is reported (the seed logs it) and treated as missing — never stored.
 * `planRealImage` is the pure decision what to do with one product; product-images.ts carries it out.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  MAX_IMAGE_BYTES,
  type ImageContentType,
} from "@/lib/schemas/product-image";
import { sniffImageType } from "@/server/storage/image-type";

export type ImageFile = {
  path: string;
  contentType: ImageContentType;
  sizeBytes: number;
};

export type ImageFiles = {
  /** File name without its extension (an SKU, or `<source>-<sourceId>`) → the checked file. */
  files: Map<string, ImageFile>;
  rejected: { file: string; reason: string }[];
};

const IMAGE_NAME = /^(.+)\.(jpe?g|png|webp)$/i;

/** The upload rules on bytes: the content type, or why the file is refused. */
export function checkImageBytes(
  bytes: Uint8Array,
): { ok: true; contentType: ImageContentType } | { ok: false; reason: string } {
  if (bytes.length === 0) return { ok: false, reason: "empty file" };
  if (bytes.length > MAX_IMAGE_BYTES) {
    return { ok: false, reason: "larger than 5 MB" };
  }
  const contentType = sniffImageType(bytes);
  if (!contentType) {
    return { ok: false, reason: "not a JPEG, PNG or WebP image" };
  }
  return { ok: true, contentType };
}

/**
 * Every image file in `dir`, checked. `label` names the setting in the error (`SEED_IMAGES_DIR …`).
 * A directory that cannot be read ends the seed before it changes anything, like SEED_SCRAPED_DIR.
 */
export async function loadImageFiles(
  dir: string,
  label: string,
): Promise<ImageFiles> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    throw new Error(`${label} ${dir} cannot be read`, { cause: error });
  }
  const out: ImageFiles = { files: new Map(), rejected: [] };
  for (const name of names.sort()) {
    const match = IMAGE_NAME.exec(name);
    if (!match) continue;
    const key = match[1]!;
    const file = path.join(dir, name);
    const reject = (reason: string) => out.rejected.push({ file, reason });
    if (out.files.has(key)) {
      reject(`a second image for ${key}`);
      continue;
    }
    // The size first, so a huge file is never read into memory.
    if ((await stat(file)).size > MAX_IMAGE_BYTES) {
      reject("larger than 5 MB");
      continue;
    }
    const bytes = await readFile(file);
    const checked = checkImageBytes(bytes);
    if (!checked.ok) {
      reject(checked.reason);
      continue;
    }
    out.files.set(key, {
      path: file,
      contentType: checked.contentType,
      sizeBytes: bytes.length,
    });
  }
  return out;
}

/** The bytes to store — checked again, so a file changed since loading is never stored unchecked. */
export async function readImageFile(file: ImageFile): Promise<Buffer> {
  const bytes = await readFile(file.path);
  const checked = checkImageBytes(bytes);
  if (
    !checked.ok ||
    checked.contentType !== file.contentType ||
    bytes.length !== file.sizeBytes
  ) {
    throw new Error(`Seed image ${file.path} changed while the seed ran`);
  }
  return bytes;
}

/** What the seed needs to know about an image a product already has. */
export type ExistingImage = {
  id: string;
  contentType: string;
  sizeBytes: number;
};

export type RealImagePlan =
  | { action: "attach" }
  | { action: "replaceDummy"; dummyImageId: string }
  /** The product already has this file: nothing to do (a repeated run). */
  | { action: "done" }
  /** Images somebody else added: never touched. */
  | { action: "leave" };

/**
 * One seed product that has a real image file. The seed's dummy is recognised only when it is certain: the product's
 * ONLY image, a PNG of exactly the byte size of the placeholder the seed draws for its category (dummy-images.ts makes
 * the same bytes every run). Anything else that is there is a supplier's, and is left alone.
 */
export function planRealImage(
  existing: readonly ExistingImage[],
  file: Pick<ImageFile, "contentType" | "sizeBytes">,
  dummySizeBytes: number,
): RealImagePlan {
  if (
    existing.some(
      (image) =>
        image.contentType === file.contentType &&
        image.sizeBytes === file.sizeBytes,
    )
  ) {
    return { action: "done" };
  }
  if (existing.length === 0) return { action: "attach" };
  const [only] = existing;
  if (
    existing.length === 1 &&
    only!.contentType === "image/png" &&
    only!.sizeBytes === dummySizeBytes
  ) {
    return { action: "replaceDummy", dummyImageId: only!.id };
  }
  return { action: "leave" };
}
