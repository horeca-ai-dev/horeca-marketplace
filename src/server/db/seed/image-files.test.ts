/** Seed image files (issue 313) on a temporary directory with tiny FICTIONAL files — never .seed-private/. */
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES } from "@/lib/schemas/product-image";
import {
  checkImageBytes,
  loadImageFiles,
  planRealImage,
  readImageFile,
} from "./image-files";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "horeca-seed-images-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("checkImageBytes (the upload rules)", () => {
  it("takes the type from the first bytes and refuses empty, oversized and other files", () => {
    expect(checkImageBytes(JPEG)).toEqual({
      ok: true,
      contentType: "image/jpeg",
    });
    expect(checkImageBytes(PNG)).toMatchObject({ contentType: "image/png" });
    expect(checkImageBytes(Buffer.from("<svg/>"))).toMatchObject({
      ok: false,
    });
    expect(checkImageBytes(Buffer.alloc(0))).toMatchObject({ ok: false });
    const big = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    JPEG.copy(big);
    expect(checkImageBytes(big)).toEqual({
      ok: false,
      reason: "larger than 5 MB",
    });
  });
});

describe("loadImageFiles", () => {
  it("keys each image by its name without extension and ignores other files", async () => {
    await writeFile(path.join(dir, "GO-1001.jpg"), JPEG);
    await writeFile(path.join(dir, "kips-77.PNG"), PNG);
    await writeFile(path.join(dir, "notes.txt"), "not an image");
    const { files, rejected } = await loadImageFiles(dir, "TEST_DIR");
    expect([...files.keys()]).toEqual(["GO-1001", "kips-77"]);
    expect(files.get("GO-1001")).toEqual({
      path: path.join(dir, "GO-1001.jpg"),
      contentType: "image/jpeg",
      sizeBytes: JPEG.length,
    });
    expect(rejected).toEqual([]);
  });

  it("rejects a file whose bytes are not an image (whatever its name), one over 5 MB and a second file per key", async () => {
    await writeFile(path.join(dir, "fake.jpg"), "<html>");
    await writeFile(path.join(dir, "big.jpg"), JPEG);
    await truncate(path.join(dir, "big.jpg"), MAX_IMAGE_BYTES + 1);
    await writeFile(path.join(dir, "twice.jpg"), JPEG);
    await writeFile(path.join(dir, "twice.png"), PNG);
    const { files, rejected } = await loadImageFiles(dir, "TEST_DIR");
    expect([...files.keys()]).toEqual(["twice"]);
    expect(rejected.map((r) => r.reason).sort()).toEqual([
      "a second image for twice",
      "larger than 5 MB",
      "not a JPEG, PNG or WebP image",
    ]);
  });

  it("fails on a directory that cannot be read, naming the setting", async () => {
    await expect(
      loadImageFiles(path.join(dir, "nope"), "SEED_IMAGES_DIR"),
    ).rejects.toThrow(/SEED_IMAGES_DIR .* cannot be read/);
  });

  it("re-checks a file before it is stored", async () => {
    await writeFile(path.join(dir, "a.jpg"), JPEG);
    const file = (await loadImageFiles(dir, "TEST_DIR")).files.get("a")!;
    expect(await readImageFile(file)).toEqual(JPEG);
    await writeFile(path.join(dir, "a.jpg"), "<html>");
    await expect(readImageFile(file)).rejects.toThrow(/changed/);
  });
});

describe("planRealImage", () => {
  const file = { contentType: "image/jpeg" as const, sizeBytes: 5000 };
  const DUMMY_SIZE = 1234;
  const image = (id: string, contentType: string, sizeBytes: number) => ({
    id,
    contentType,
    sizeBytes,
  });

  it("attaches the file to a product without images", () => {
    expect(planRealImage([], file, DUMMY_SIZE)).toEqual({ action: "attach" });
  });

  it("replaces the seed's dummy: the only image, a PNG of the dummy's exact size", () => {
    expect(
      planRealImage([image("d", "image/png", DUMMY_SIZE)], file, DUMMY_SIZE),
    ).toEqual({ action: "replaceDummy", dummyImageId: "d" });
  });

  it("does nothing when the product already has this file (a repeated run)", () => {
    expect(
      planRealImage([image("r", "image/jpeg", 5000)], file, DUMMY_SIZE),
    ).toEqual({ action: "done" });
  });

  it("leaves a supplier's images alone: another PNG, another type, or a dummy next to other images", () => {
    for (const existing of [
      [image("a", "image/png", DUMMY_SIZE + 1)],
      [image("a", "image/webp", DUMMY_SIZE)],
      [image("d", "image/png", DUMMY_SIZE), image("b", "image/jpeg", 99)],
    ]) {
      expect(planRealImage(existing, file, DUMMY_SIZE)).toEqual({
        action: "leave",
      });
    }
  });
});
