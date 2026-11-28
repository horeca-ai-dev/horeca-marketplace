/**
 * Product image upload (D6-B0) against a real, migrated Postgres with RLS on and a real Garage: the service
 * `addProductImage` (row + job in one transaction) and the whole upload flow `handleProductImageUpload`
 * (limits, magic bytes, bytes-first order, clean-up). Nothing is mocked.
 *
 * Fixtures are committed as horeca_owner and removed in afterAll (rows, stored objects and queued jobs).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import { MAX_IMAGE_BYTES } from "@/lib/schemas/product-image";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound, Validation } from "@/server/domain/errors";
import {
  addProductImage,
  listMainImages,
  listProductImages,
} from "@/server/domain/product-images";
import { handleProductImageUpload } from "@/server/http/product-image-upload";
import { stopWebBoss } from "@/server/jobs/boss";
import { StorageError, storage } from "@/server/storage";
import { productOriginalKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { products, productImages, categories, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_iA_${run}`;
const supplierB = `t_iB_${run}`;
const supplierS = `t_iS_${run}`; // suspended
const buyer = `t_iBuy_${run}`;
const orgIds = [supplierA, supplierB, supplierS, buyer];

const actor = (
  orgId: string,
  orgType: Actor["orgType"],
  role: Actor["role"] = "owner",
): Actor => ({ userId: `u_${orgId}_${role}`, orgId, orgType, role });
const ownerA = actor(supplierA, "supplier");
const memberA = actor(supplierA, "supplier", "member");
const ownerB = actor(supplierB, "supplier");
const suspended = actor(supplierS, "supplier");
const buyerActor = actor(buyer, "buyer");

const as = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTx(a, fn);

let categoryId: string;

/** Every image id of this run, so afterAll can remove the objects and the jobs. */
const imageIds: string[] = [];
const newId = () => {
  const id = randomUUID();
  imageIds.push(id);
  return id;
};

let n = 0;
async function seedProduct(
  over: Partial<typeof products.$inferInsert> = {},
): Promise<typeof products.$inferSelect> {
  n += 1;
  const [row] = await owner
    .insert(products)
    .values({
      supplierOrgId: supplierA,
      categoryId,
      sku: `IMG-${run}-${n}`,
      name: "Fixture",
      basePriceCents: 1000,
      vatRateBps: 2100,
      attributes: {},
      ...over,
    })
    .returning();
  return row!;
}

const imageInput = (
  productId: string,
  over: Partial<Parameters<typeof addProductImage>[2]> = {},
) => ({
  productId,
  imageId: newId(),
  contentType: "image/jpeg" as const,
  sizeBytes: 1234,
  ...over,
});

const rowsOf = (productId: string) =>
  owner
    .select()
    .from(productImages)
    .where(eq(productImages.productId, productId))
    .orderBy(productImages.position);

async function jobsFor(imageId: string): Promise<number> {
  const res = await owner.execute<{ n: number }>(
    sql`select count(*)::int as n from pgboss.job where name = 'image.resize' and data->>'imageId' = ${imageId}`,
  );
  return res.rows[0]!.n;
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail, but it succeeded");
}

// ───────────────────────── files and requests ─────────────────────────

const JPEG_START = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpeg = (size = 2048) =>
  Buffer.concat([JPEG_START, randomBytes(size - JPEG_START.length)]);

function uploadRequest(
  bytes: Buffer | null,
  opts: { name?: string; type?: string; alt?: string } = {},
): Request {
  const form = new FormData();
  if (bytes) {
    form.set(
      "file",
      new File([new Uint8Array(bytes)], opts.name ?? "photo.jpg", {
        type: opts.type ?? "image/jpeg",
      }),
    );
  }
  if (opts.alt !== undefined) form.set("alt", opts.alt);
  return new Request("http://localhost/api/products/x/images", {
    method: "POST",
    body: form,
  });
}

async function uploadOk(
  a: Actor,
  productId: string,
  request: Request,
): Promise<{ id: string; response: Response }> {
  const id = newId();
  const response = await handleProductImageUpload(request, a, productId, {
    newImageId: () => id,
  });
  return { id, response };
}

async function uploadFailure(
  a: Actor,
  productId: string,
  request: Request,
): Promise<{ id: string; error: unknown }> {
  const id = newId();
  const error = await failure(
    handleProductImageUpload(request, a, productId, { newImageId: () => id }),
  );
  return { id, error };
}

// ───────────────────────── fixtures ─────────────────────────

beforeAll(async () => {
  const now = new Date();
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(orgProfiles).values(
    orgIds.map((id, i) => ({
      organizationId: id,
      type: id === buyer ? ("buyer" as const) : ("supplier" as const),
      status: id === supplierS ? ("suspended" as const) : ("approved" as const),
      legalName: `Firma ${id}`,
      taxId: String(
        30_000_000 + i * 1_000 + (Number.parseInt(run, 16) % 1_000),
      ),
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
      path: `ti_${run}`,
      slug: `ti-${run}`,
      name: "Images",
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
    sql`delete from categories where path = ${`ti_${run}`}::ltree`,
  );
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  if (imageIds.length > 0) {
    await owner.execute(
      sql`delete from pgboss.job where name = 'image.resize' and data->>'imageId' in (${sql.join(
        imageIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    );
  }
  for (const id of imageIds) await storage.delete(productOriginalKey(id));
  await ownerPool.end();
  await stopWebBoss();
  await closeDb();
});

/** An image row written directly (as the owner), in the status a test needs. */
async function seedImage(
  productId: string,
  position: number,
  status: "pending" | "ready" | "failed",
  over: Partial<typeof productImages.$inferInsert> = {},
): Promise<string> {
  const id = newId();
  await owner.insert(productImages).values({
    id,
    productId,
    supplierOrgId: supplierA,
    position,
    originalKey: productOriginalKey(id),
    contentType: "image/jpeg",
    sizeBytes: 1234,
    status,
    ...(status === "ready" ? { width: 800, height: 600 } : {}),
    ...over,
  });
  return id;
}

// ───────────────────────── listProductImages / listMainImages (D6-A2) ─────────────────────────

describe("listProductImages", () => {
  it("returns every image of an own product in position order, with its status — and no object key", async () => {
    const product = await seedProduct();
    const second = await seedImage(product.id, 1, "pending");
    const first = await seedImage(product.id, 0, "ready", { alt: "Sprijeda" });
    const third = await seedImage(product.id, 2, "failed");

    const images = await as(memberA, (tx) =>
      listProductImages(tx, memberA, product.id),
    );
    expect(images).toEqual([
      {
        id: first,
        position: 0,
        alt: "Sprijeda",
        status: "ready",
        width: 800,
        height: 600,
      },
      {
        id: second,
        position: 1,
        alt: null,
        status: "pending",
        width: null,
        height: null,
      },
      {
        id: third,
        position: 2,
        alt: null,
        status: "failed",
        width: null,
        height: null,
      },
    ]);
  });

  it("a product without images gives an empty list", async () => {
    const product = await seedProduct();
    expect(
      await as(ownerA, (tx) => listProductImages(tx, ownerA, product.id)),
    ).toEqual([]);
  });

  it("another supplier's product (even an active one), a missing product and a buyer all answer NotFound", async () => {
    const product = await seedProduct({ status: "active" });
    await seedImage(product.id, 0, "ready");
    const foreign = await failure(
      as(ownerB, (tx) => listProductImages(tx, ownerB, product.id)),
    );
    const missing = await failure(
      as(ownerA, (tx) => listProductImages(tx, ownerA, randomUUID())),
    );
    const asBuyer = await failure(
      as(buyerActor, (tx) => listProductImages(tx, buyerActor, product.id)),
    );
    for (const error of [foreign, missing, asBuyer]) {
      expect(error).toBeInstanceOf(NotFound);
    }
  });

  it("a malformed product id is a validation error, not a database error", async () => {
    expect(
      await failure(
        as(ownerA, (tx) => listProductImages(tx, ownerA, "not-a-uuid")),
      ),
    ).toBeInstanceOf(Validation);
  });
});

describe("listMainImages", () => {
  it("gives each product its first READY image by position; products without one are left out", async () => {
    const withMain = await seedProduct();
    const main = await seedImage(withMain.id, 0, "ready", { alt: "Glavna" });
    await seedImage(withMain.id, 1, "ready");

    // The main image failed: the next ready one is the thumbnail.
    const fallback = await seedProduct();
    await seedImage(fallback.id, 0, "failed");
    await seedImage(fallback.id, 1, "pending");
    const third = await seedImage(fallback.id, 2, "ready");

    const onlyPending = await seedProduct();
    await seedImage(onlyPending.id, 0, "pending");
    const none = await seedProduct();

    const result = await as(memberA, (tx) =>
      listMainImages(tx, memberA, [
        withMain.id,
        fallback.id,
        onlyPending.id,
        none.id,
      ]),
    );
    expect(
      [...result].sort((a, b) => a.productId.localeCompare(b.productId)),
    ).toEqual(
      [
        { productId: withMain.id, imageId: main, alt: "Glavna" },
        { productId: fallback.id, imageId: third, alt: null },
      ].sort((a, b) => a.productId.localeCompare(b.productId)),
    );
  });

  it("never returns another supplier's images, even for an active product's id", async () => {
    const product = await seedProduct({ status: "active" });
    await seedImage(product.id, 0, "ready");
    expect(
      await as(ownerB, (tx) => listMainImages(tx, ownerB, [product.id])),
    ).toEqual([]);
  });

  it("no ids: an empty list without a query; a buyer: NotFound; a bad id: validation error", async () => {
    expect(await as(ownerA, (tx) => listMainImages(tx, ownerA, []))).toEqual(
      [],
    );
    expect(
      await failure(as(buyerActor, (tx) => listMainImages(tx, buyerActor, []))),
    ).toBeInstanceOf(NotFound);
    expect(
      await failure(as(ownerA, (tx) => listMainImages(tx, ownerA, ["x"]))),
    ).toBeInstanceOf(Validation);
  });
});

// ───────────────────────── addProductImage ─────────────────────────

describe("addProductImage", () => {
  it("records a pending image at position 0 and enqueues the resize job with it", async () => {
    const product = await seedProduct();
    const input = imageInput(product.id, { alt: "  Frižider  " });
    const image = await as(ownerA, (tx) => addProductImage(tx, ownerA, input));

    expect(image).toMatchObject({
      id: input.imageId,
      productId: product.id,
      supplierOrgId: supplierA,
      position: 0,
      alt: "Frižider",
      originalKey: `products/${input.imageId}/original`,
      contentType: "image/jpeg",
      sizeBytes: 1234,
      status: "pending",
      width: null,
    });
    expect(await jobsFor(input.imageId)).toBe(1);
  });

  it("lets any member of the supplier add an image", async () => {
    const product = await seedProduct();
    await as(memberA, (tx) =>
      addProductImage(tx, memberA, imageInput(product.id)),
    );
    expect(await rowsOf(product.id)).toHaveLength(1);
  });

  it("gives the lowest free position, so a gap left by a deleted image is filled", async () => {
    const product = await seedProduct();
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const input = imageInput(product.id);
      ids.push(input.imageId);
      await as(ownerA, (tx) => addProductImage(tx, ownerA, input));
    }
    await owner.delete(productImages).where(eq(productImages.id, ids[1]!)); // position 1 is free again

    const again = await as(ownerA, (tx) =>
      addProductImage(tx, ownerA, imageInput(product.id)),
    );
    expect(again.position).toBe(1);
  });

  it("refuses a ninth image (409) and leaves exactly eight rows", async () => {
    const product = await seedProduct();
    for (let i = 0; i < 8; i += 1) {
      await as(ownerA, (tx) =>
        addProductImage(tx, ownerA, imageInput(product.id)),
      );
    }
    const ninth = imageInput(product.id);
    const error = await failure(
      as(ownerA, (tx) => addProductImage(tx, ownerA, ninth)),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect(await rowsOf(product.id)).toHaveLength(8);
    expect(await jobsFor(ninth.imageId)).toBe(0);
  });

  it("two uploads racing for the last free position: one wins, the other gets a 409", async () => {
    const product = await seedProduct();
    for (let i = 0; i < 7; i += 1) {
      await as(ownerA, (tx) =>
        addProductImage(tx, ownerA, imageInput(product.id)),
      );
    }
    const results = await Promise.allSettled([
      as(ownerA, (tx) => addProductImage(tx, ownerA, imageInput(product.id))),
      as(ownerA, (tx) => addProductImage(tx, ownerA, imageInput(product.id))),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected");
    expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(Conflict);
    expect(await rowsOf(product.id)).toHaveLength(8);
  });

  it("another supplier's product, a missing product and a buyer all answer NotFound", async () => {
    const product = await seedProduct();
    const foreign = await failure(
      as(ownerB, (tx) => addProductImage(tx, ownerB, imageInput(product.id))),
    );
    const missing = await failure(
      as(ownerA, (tx) => addProductImage(tx, ownerA, imageInput(randomUUID()))),
    );
    const asBuyer = await failure(
      as(buyerActor, (tx) =>
        addProductImage(tx, buyerActor, imageInput(product.id)),
      ),
    );
    for (const error of [foreign, missing, asBuyer]) {
      expect(error).toBeInstanceOf(NotFound);
    }
    expect(await rowsOf(product.id)).toHaveLength(0);
  });

  it("an archived product and a suspended supplier answer 409", async () => {
    const archived = await seedProduct({ status: "archived" });
    expect(
      await failure(
        as(ownerA, (tx) =>
          addProductImage(tx, ownerA, imageInput(archived.id)),
        ),
      ),
    ).toBeInstanceOf(Conflict);

    const ofSuspended = await seedProduct({ supplierOrgId: supplierS });
    expect(
      await failure(
        as(suspended, (tx) =>
          addProductImage(tx, suspended, imageInput(ofSuspended.id)),
        ),
      ),
    ).toBeInstanceOf(Conflict);
  });

  it("rejects a type outside JPEG / PNG / WebP and a size over 5 MB (422)", async () => {
    const product = await seedProduct();
    const gif = await failure(
      as(ownerA, (tx) =>
        addProductImage(
          tx,
          ownerA,
          imageInput(product.id, { contentType: "image/gif" as "image/png" }),
        ),
      ),
    );
    const huge = await failure(
      as(ownerA, (tx) =>
        addProductImage(
          tx,
          ownerA,
          imageInput(product.id, { sizeBytes: MAX_IMAGE_BYTES + 1 }),
        ),
      ),
    );
    expect(gif).toBeInstanceOf(Validation);
    expect(huge).toBeInstanceOf(Validation);
  });

  it("a rolled-back transaction leaves neither the row nor the job", async () => {
    const product = await seedProduct();
    const input = imageInput(product.id);
    await failure(
      as(ownerA, async (tx) => {
        await addProductImage(tx, ownerA, input);
        throw new Error("boom");
      }),
    );
    expect(await rowsOf(product.id)).toHaveLength(0);
    expect(await jobsFor(input.imageId)).toBe(0);
  });
});

// ───────────────────────── handleProductImageUpload ─────────────────────────

describe("handleProductImageUpload", () => {
  it("stores the original, records the row, queues the job — and answers 201", async () => {
    const product = await seedProduct();
    const bytes = jpeg(4096);
    const { id, response } = await uploadOk(
      ownerA,
      product.id,
      uploadRequest(bytes, { alt: "Pogled sprijeda" }),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id,
      position: 0,
      status: "pending",
      contentType: "image/jpeg",
      sizeBytes: 4096,
      alt: "Pogled sprijeda",
    });
    const stored = await storage.get(productOriginalKey(id));
    expect(stored?.contentType).toBe("image/jpeg");
    expect(stored?.size).toBe(4096);
    expect(await jobsFor(id)).toBe(1);
    expect(await rowsOf(product.id)).toHaveLength(1);
  });

  it("decides the type from the bytes: a PNG sent as `photo.jpg` / image/jpeg is stored as image/png", async () => {
    const product = await seedProduct();
    const png = Buffer.concat([PNG_START, randomBytes(500)]);
    const { id, response } = await uploadOk(
      ownerA,
      product.id,
      uploadRequest(png, { name: "photo.jpg", type: "image/jpeg" }),
    );
    expect(response.status).toBe(201);
    expect((await response.json()).contentType).toBe("image/png");
    expect((await storage.get(productOriginalKey(id)))?.contentType).toBe(
      "image/png",
    );
  });

  it("refuses a text file that calls itself `photo.png` / image/png (415) and stores nothing", async () => {
    const product = await seedProduct();
    const { id, response } = await uploadOk(
      ownerA,
      product.id,
      uploadRequest(Buffer.from("<script>alert(1)</script>"), {
        name: "photo.png",
        type: "image/png",
      }),
    );
    expect(response.status).toBe(415);
    expect(response.headers.get("content-type")).toBe(
      "application/problem+json",
    );
    expect(await storage.head(productOriginalKey(id))).toBeNull();
    expect(await rowsOf(product.id)).toHaveLength(0);
  });

  it("refuses an image over 5 MB (413) and stores nothing", async () => {
    const product = await seedProduct();
    const tooBig = jpeg(MAX_IMAGE_BYTES + 1);
    const { id, response } = await uploadOk(
      ownerA,
      product.id,
      uploadRequest(tooBig),
    );
    expect(response.status).toBe(413);
    expect(await storage.head(productOriginalKey(id))).toBeNull();
    expect(await rowsOf(product.id)).toHaveLength(0);
  });

  it("accepts an image of exactly 5 MB", async () => {
    const product = await seedProduct();
    const { response } = await uploadOk(
      ownerA,
      product.id,
      uploadRequest(jpeg(MAX_IMAGE_BYTES)),
    );
    expect(response.status).toBe(201);
  });

  it("answers 422 for a body that is not multipart and for a form without a file", async () => {
    const product = await seedProduct();
    const json = new Request("http://localhost/api/products/x/images", {
      method: "POST",
      body: JSON.stringify({ file: "nope" }),
      headers: { "content-type": "application/json" },
    });
    expect((await uploadOk(ownerA, product.id, json)).response.status).toBe(
      422,
    );
    expect(
      (await uploadOk(ownerA, product.id, uploadRequest(null, { alt: "x" })))
        .response.status,
    ).toBe(422);
    expect(
      (await uploadOk(ownerA, product.id, uploadRequest(Buffer.alloc(0))))
        .response.status,
    ).toBe(422);
  });

  it("stores the bytes BEFORE the row exists: nothing goes to the storage inside the transaction", async () => {
    const product = await seedProduct();
    const id = newId();
    const realPut = storage.put;
    let rowsWhenPutRuns = -1;
    let openTransactionsWhenPutRuns = -1;
    const spy = vi.spyOn(storage, "put").mockImplementation(async (...args) => {
      rowsWhenPutRuns = (await rowsOf(product.id)).length;
      // An open transaction holds a "virtualxid" lock for as long as it lasts (pg_locks is visible to every
      // role; `state` in pg_stat_activity is not, for the owner). Integration files run one after another,
      // so an app-login transaction open right now would be OUR transaction, waiting for the storage.
      const open = await owner.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
            where l.locktype = 'virtualxid' and a.usename = 'horeca_app'`,
      );
      openTransactionsWhenPutRuns = open.rows[0]!.n;
      return realPut(...args);
    });
    try {
      const response = await handleProductImageUpload(
        uploadRequest(jpeg()),
        ownerA,
        product.id,
        { newImageId: () => id },
      );
      expect(response.status).toBe(201);
    } finally {
      spy.mockRestore();
    }
    expect(rowsWhenPutRuns).toBe(0);
    expect(openTransactionsWhenPutRuns).toBe(0);
    expect(await rowsOf(product.id)).toHaveLength(1);
  });

  it("when the storage fails there is no row and no job (never a row without bytes)", async () => {
    const product = await seedProduct();
    const id = newId();
    const spy = vi
      .spyOn(storage, "put")
      .mockRejectedValue(new StorageError("put", new Error("garage is down")));
    try {
      const error = await failure(
        handleProductImageUpload(uploadRequest(jpeg()), ownerA, product.id, {
          newImageId: () => id,
        }),
      );
      expect(error).toBeInstanceOf(StorageError);
    } finally {
      spy.mockRestore();
    }
    expect(await rowsOf(product.id)).toHaveLength(0);
    expect(await jobsFor(id)).toBe(0);
  });

  it("a failed transaction deletes the object that was stored first (the ninth image)", async () => {
    const product = await seedProduct();
    for (let i = 0; i < 8; i += 1) {
      await as(ownerA, (tx) =>
        addProductImage(tx, ownerA, imageInput(product.id)),
      );
    }
    const { id, error } = await uploadFailure(
      ownerA,
      product.id,
      uploadRequest(jpeg()),
    );
    expect(error).toBeInstanceOf(Conflict);
    expect(await storage.head(productOriginalKey(id))).toBeNull();
    expect(await rowsOf(product.id)).toHaveLength(8);
  });

  it("another supplier's product: NotFound, and the stored object is gone again", async () => {
    const product = await seedProduct();
    const { id, error } = await uploadFailure(
      ownerB,
      product.id,
      uploadRequest(jpeg()),
    );
    expect(error).toBeInstanceOf(NotFound);
    expect(await storage.head(productOriginalKey(id))).toBeNull();
  });

  it("a buyer is refused before the body is read; a malformed product id is a 404", async () => {
    const product = await seedProduct();
    let bodyRead = false;
    // highWaterMark 0: `pull` runs only when somebody actually reads (a default stream pulls once up front).
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          bodyRead = true;
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("http://localhost/api/products/x/images", {
      method: "POST",
      body,
      headers: { "content-type": "multipart/form-data; boundary=x" },
      duplex: "half",
    } as RequestInit);

    expect(
      await failure(handleProductImageUpload(request, buyerActor, product.id)),
    ).toBeInstanceOf(NotFound);
    expect(bodyRead).toBe(false);

    expect(
      await failure(
        handleProductImageUpload(uploadRequest(jpeg()), ownerA, "not-a-uuid"),
      ),
    ).toBeInstanceOf(NotFound);
  });
});
