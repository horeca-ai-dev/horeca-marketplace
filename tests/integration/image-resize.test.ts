/**
 * The image job (D6-B1) and the media route logic, against a real Postgres (RLS on), a real Garage and the real
 * sharp — images are made by sharp itself, nothing is mocked except the one place where the storage must fail.
 *
 * Fixtures are committed as horeca_owner and removed in afterAll (rows and every object of this run).
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { buffer } from "node:stream/consumers";
import { Pool } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { handleProductMedia } from "@/server/http/product-media";
import {
  MAX_INPUT_PIXELS,
  processImageResize,
} from "@/server/jobs/image-resize";
import { StorageError, storage } from "@/server/storage";
import {
  IMAGE_WIDTHS,
  productImageKey,
  productOriginalKey,
} from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, productImages, categories, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_rA_${run}`;
const supplierB = `t_rB_${run}`;
const buyer = `t_rBuy_${run}`;
const orgIds = [supplierA, supplierB, buyer];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const ownerA = actor(supplierA, "supplier");
const ownerB = actor(supplierB, "supplier");
const buyerActor = actor(buyer, "buyer");

let categoryId: string;

const imageIds: string[] = [];

// ───────────────────────── helpers ─────────────────────────

/** A real picture made by sharp: a solid colour, with a gradient-free fill so it stays small. */
const raw = (width: number, height: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 40, b: 40 },
    },
  });
const jpeg = (width: number, height: number) =>
  raw(width, height).jpeg().toBuffer();

/**
 * Stores `bytes` as the original of a new `pending` image — on a NEW product of its own (status `active` or
 * `draft`), so the 8 positions of one product can never run out. This is what the upload route leaves behind.
 */
async function pendingImage(
  kind: "active" | "draft",
  bytes: Buffer,
  over: Partial<typeof productImages.$inferInsert> = {},
): Promise<string> {
  const id = randomUUID();
  imageIds.push(id);
  await storage.put(productOriginalKey(id), bytes, {
    contentType: "image/jpeg",
  });
  await owner.insert(productImages).values({
    id,
    productId: await seedProduct(kind),
    supplierOrgId: supplierA,
    position: 0,
    originalKey: productOriginalKey(id),
    contentType: "image/jpeg",
    sizeBytes: bytes.length,
    ...over,
  });
  return id;
}

/** A product of its own, so the 8 positions of one product are never used up. */
async function seedProduct(
  status: "active" | "draft",
  supplierOrgId = supplierA,
): Promise<string> {
  const [row] = await owner
    .insert(products)
    .values({
      supplierOrgId,
      categoryId,
      sku: `RS-${run}-${randomInt(1e9)}`,
      name: "Fixture",
      basePriceCents: 1000,
      vatRateBps: 2100,
      status,
      attributes: {},
    })
    .returning({ id: products.id });
  return row!.id;
}

const rowOf = async (id: string) =>
  (
    await owner.select().from(productImages).where(eq(productImages.id, id))
  )[0]!;

/** The stored size as a sharp-readable buffer + its metadata. */
async function storedSize(id: string, width: (typeof IMAGE_WIDTHS)[number]) {
  const object = await storage.get(productImageKey(id, width));
  if (!object) return null;
  const bytes = await buffer(object.body);
  return {
    bytes,
    contentType: object.contentType,
    meta: await sharp(bytes).metadata(),
  };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

// ───────────────────────── fixtures ─────────────────────────

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: "approved" as const,
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
  const [category] = await owner
    .insert(categories)
    .values({
      parentId: null,
      path: `tr_${run}`,
      slug: `tr-${run}`,
      name: "Resize",
      depth: 1,
    })
    .returning({ id: categories.id });
  categoryId = category!.id;
});

afterAll(async () => {
  await owner
    .delete(productImages)
    .where(inArray(productImages.supplierOrgId, orgIds));
  await owner.delete(products).where(inArray(products.supplierOrgId, orgIds));
  await owner.execute(
    sql`delete from categories where path = ${`tr_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  for (const id of imageIds) {
    await storage.delete(productOriginalKey(id));
    for (const width of IMAGE_WIDTHS) {
      await storage.delete(productImageKey(id, width));
    }
  }
  await ownerPool.end();
  await closeDb();
});

// ───────────────────────── processImageResize ─────────────────────────

describe("processImageResize", () => {
  it("writes the three WebP sizes, keeps the original and marks the row ready with the original's size", async () => {
    const id = await pendingImage("active", await jpeg(2000, 1500));
    await processImageResize({ imageId: id });

    const row = await rowOf(id);
    expect(row).toMatchObject({ status: "ready", width: 2000, height: 1500 });
    for (const width of IMAGE_WIDTHS) {
      const size = await storedSize(id, width);
      expect(size?.contentType).toBe("image/webp");
      expect(size?.meta.format).toBe("webp");
      expect(size?.meta.width).toBe(width);
      expect(size?.meta.height).toBe(Math.round((1500 * width) / 2000));
    }
    expect(await storage.head(productOriginalKey(id))).not.toBeNull();
  });

  it("does not enlarge a small original: 400 px gives 320, then two files that are 400 px wide", async () => {
    const id = await pendingImage("active", await jpeg(400, 300));
    await processImageResize({ imageId: id });

    expect(await rowOf(id)).toMatchObject({ width: 400, height: 300 });
    expect((await storedSize(id, 320))?.meta.width).toBe(320);
    expect((await storedSize(id, 640))?.meta.width).toBe(400);
    expect((await storedSize(id, 1280))?.meta.width).toBe(400);
  });

  it("applies the EXIF rotation: a 1000 × 600 picture marked 'rotate 90°' is stored as 600 × 1000", async () => {
    const bytes = await raw(1000, 600)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(bytes).metadata()).orientation).toBe(6); // the fixture really carries the tag
    const id = await pendingImage("active", bytes);
    await processImageResize({ imageId: id });

    expect(await rowOf(id)).toMatchObject({ width: 600, height: 1000 });
    const size = await storedSize(id, 320);
    expect(size?.meta.width).toBe(320);
    expect(size?.meta.height).toBe(533);
    expect(size?.meta.orientation ?? 1).toBe(1);
  });

  it("strips EXIF metadata from the sizes", async () => {
    const bytes = await raw(800, 600)
      .jpeg()
      .withExif({ IFD0: { Copyright: "secret-owner" } })
      .toBuffer();
    expect((await sharp(bytes).metadata()).exif).toBeDefined(); // the fixture carries EXIF
    const id = await pendingImage("active", bytes);
    await processImageResize({ imageId: id });

    for (const width of IMAGE_WIDTHS) {
      const size = await storedSize(id, width);
      expect(size?.meta.exif).toBeUndefined();
      expect(size?.bytes.includes(Buffer.from("secret-owner"))).toBe(false);
    }
  });

  it("is idempotent: a ready image is not touched, and a second run after a crash gives the same three files", async () => {
    const id = await pendingImage("active", await jpeg(1200, 800));
    await processImageResize({ imageId: id });

    const put = vi.spyOn(storage, "put");
    try {
      await processImageResize({ imageId: id }); // ready: nothing to do
      expect(put).not.toHaveBeenCalled();
    } finally {
      put.mockRestore();
    }

    // The job crashed after writing the files but before the row was marked: pending again, same input.
    await owner
      .update(productImages)
      .set({ status: "pending", width: null, height: null })
      .where(eq(productImages.id, id));
    await processImageResize({ imageId: id });
    expect(await rowOf(id)).toMatchObject({
      status: "ready",
      width: 1200,
      height: 800,
    });
    const { objects } = await storage.list(`products/${id}/`);
    expect(objects.map((o) => o.key).sort()).toEqual(
      [
        productOriginalKey(id),
        ...IMAGE_WIDTHS.map((w) => productImageKey(id, w)),
      ].sort(),
    );
  });

  it("a file that is not an image becomes failed, writes nothing, and ends the job without a retry", async () => {
    const garbage = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]), // passes the upload's signature check, is not a picture
      randomBytes(2000),
    ]);
    const id = await pendingImage("active", garbage);

    await expect(processImageResize({ imageId: id })).resolves.toBeUndefined();

    expect((await rowOf(id)).status).toBe("failed");
    for (const width of IMAGE_WIDTHS) {
      expect(await storage.head(productImageKey(id, width))).toBeNull();
    }
  });

  it("an image over the pixel limit becomes failed (decompression bomb)", async () => {
    const side = Math.ceil(Math.sqrt(MAX_INPUT_PIXELS)) + 100;
    const bomb = await raw(side, side).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(5 * 1024 * 1024); // small on disk, huge once decoded
    const id = await pendingImage("active", bomb, {
      contentType: "image/png",
    });

    await expect(processImageResize({ imageId: id })).resolves.toBeUndefined();
    expect((await rowOf(id)).status).toBe("failed");
  }, 60_000);

  it("a missing original becomes failed", async () => {
    const id = await pendingImage("active", await jpeg(300, 300));
    await storage.delete(productOriginalKey(id));

    await expect(processImageResize({ imageId: id })).resolves.toBeUndefined();
    expect((await rowOf(id)).status).toBe("failed");
  });

  it("a payload whose row does not exist ends quietly", async () => {
    await expect(
      processImageResize({ imageId: randomUUID() }),
    ).resolves.toBeUndefined();
  });

  it("a storage failure throws so pg-boss retries, and the row stays pending", async () => {
    const id = await pendingImage("active", await jpeg(600, 400));
    const put = vi
      .spyOn(storage, "put")
      .mockRejectedValue(new StorageError("put", new Error("garage is down")));
    try {
      expect(await failure(processImageResize({ imageId: id }))).toBeInstanceOf(
        StorageError,
      );
    } finally {
      put.mockRestore();
    }
    expect((await rowOf(id)).status).toBe("pending");
  });

  it("when the LAST attempt fails too, the row becomes failed (and the error is still thrown)", async () => {
    const id = await pendingImage("active", await jpeg(600, 400));
    const put = vi
      .spyOn(storage, "put")
      .mockRejectedValue(new StorageError("put", new Error("garage is down")));
    try {
      expect(
        await failure(
          processImageResize({ imageId: id }, { isLastAttempt: true }),
        ),
      ).toBeInstanceOf(StorageError);
    } finally {
      put.mockRestore();
    }
    expect((await rowOf(id)).status).toBe("failed");
  });
});

// ───────────────────────── handleProductMedia ─────────────────────────

describe("handleProductMedia", () => {
  let readyActive: string; // ready image of the ACTIVE product
  let readyDraft: string; // ready image of the DRAFT product

  beforeAll(async () => {
    readyActive = await pendingImage("active", await jpeg(1000, 700));
    readyDraft = await pendingImage("draft", await jpeg(1000, 700));
    await processImageResize({ imageId: readyActive });
    await processImageResize({ imageId: readyDraft });
  });

  it("streams the stored bytes with the media headers", async () => {
    const response = await handleProductMedia(ownerA, readyActive, "640.webp");
    const stored = await storedSize(readyActive, 640);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-length")).toBe(
      String(stored!.bytes.length),
    );
    expect(
      Buffer.from(await response.arrayBuffer()).equals(stored!.bytes),
    ).toBe(true);
  });

  it("an image of an ACTIVE product is visible to every logged-in organization", async () => {
    for (const who of [ownerA, ownerB, buyerActor]) {
      const response = await handleProductMedia(who, readyActive, "320.webp");
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    }
  });

  it("an image of a DRAFT product is visible to its supplier only (RLS)", async () => {
    const own = await handleProductMedia(ownerA, readyDraft, "320.webp");
    expect(own.status).toBe(200);
    await own.arrayBuffer();

    for (const who of [ownerB, buyerActor]) {
      expect(
        await failure(handleProductMedia(who, readyDraft, "320.webp")),
      ).toBeInstanceOf(NotFound);
    }
  });

  it("only a ready image is served: pending and failed rows are NotFound even when the size files exist", async () => {
    // The files ARE in the bucket (the job wrote them); what decides is the row's status — so this test would
    // stay green if the status check were removed only when the files were missing, which is why they are not.
    for (const status of ["pending", "failed"] as const) {
      const id = await pendingImage("active", await jpeg(300, 300));
      await processImageResize({ imageId: id });
      expect(await storage.head(productImageKey(id, 320))).not.toBeNull();
      await owner
        .update(productImages)
        .set({ status })
        .where(eq(productImages.id, id));

      expect(
        await failure(handleProductMedia(ownerA, id, "320.webp")),
        status,
      ).toBeInstanceOf(NotFound);
    }
  });

  it("serves only the three sizes — never the original, never another spelling", async () => {
    for (const file of [
      "original",
      "999.webp",
      "0320.webp",
      "320.png",
      "320.webp.png",
      "320",
      "",
      "../320.webp",
    ]) {
      expect(
        await failure(handleProductMedia(ownerA, readyActive, file)),
        file,
      ).toBeInstanceOf(NotFound);
    }
  });

  it("an unknown or malformed image id is NotFound", async () => {
    for (const id of [randomUUID(), "not-a-uuid", ""]) {
      expect(
        await failure(handleProductMedia(ownerA, id, "320.webp")),
      ).toBeInstanceOf(NotFound);
    }
  });

  it("a ready row whose file is gone from the bucket is NotFound, not an error", async () => {
    const id = await pendingImage("active", await jpeg(500, 500));
    await processImageResize({ imageId: id });
    await storage.delete(productImageKey(id, 320));

    expect(
      await failure(handleProductMedia(ownerA, id, "320.webp")),
    ).toBeInstanceOf(NotFound);
  });
});
