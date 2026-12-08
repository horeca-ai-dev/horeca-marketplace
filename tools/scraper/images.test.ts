/** Image download (issue 313): fake fetch, fake clock, a temporary directory — no network, no .seed-private/. */
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPoliteClient, PRODUCT_TOKEN, userAgent } from "./client";
import { downloadImages, imageExtension, MAX_IMAGE_BYTES } from "./images";
import { fakeClock, fakeFetch, type FakeResponse } from "./testing";
import type { ScrapedProduct } from "./types";

const ORIGIN = "https://shop.example";
const ROBOTS = `${ORIGIN}/robots.txt`;

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "horeca-scraper-images-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function product(sourceId: string, imagePath: string | null): ScrapedProduct {
  return {
    source: "fake",
    sourceId,
    name: `Product ${sourceId}`,
    brand: null,
    url: `${ORIGIN}/p/${sourceId}`,
    imageUrl: imagePath === null ? null : `${ORIGIN}${imagePath}`,
    grossPriceCents: 100,
    currency: "EUR",
    listingUrl: `${ORIGIN}/a`,
    categoryHint: null,
  };
}

function setup(pages: Record<string, FakeResponse | Error>) {
  const clock = fakeClock();
  const fetch = fakeFetch(clock, pages);
  const logs: string[] = [];
  const client = createPoliteClient({
    fetch,
    userAgent: userAgent("someone@example.com"),
    productToken: PRODUCT_TOKEN,
    minDelayMs: 3000,
    clock,
    log: (message) => logs.push(message),
  });
  const download = (products: ScrapedProduct[]) =>
    downloadImages(products, {
      client,
      dir,
      log: (message) => logs.push(message),
    });
  return { download, fetch, logs };
}

describe("imageExtension", () => {
  it("names JPEG, PNG and WebP by their first bytes, and nothing else", () => {
    expect(imageExtension(JPEG)).toBe("jpg");
    expect(imageExtension(PNG)).toBe("png");
    expect(imageExtension(WEBP)).toBe("webp");
    expect(imageExtension(new TextEncoder().encode("<html>"))).toBeNull();
    expect(imageExtension(new Uint8Array())).toBeNull();
  });
});

describe("downloadImages", () => {
  it("saves each image as <source>-<sourceId>.<type from the bytes>, whatever the URL says", async () => {
    const { download } = setup({
      [ROBOTS]: { body: "" },
      [`${ORIGIN}/img/1.webp`]: { bytes: JPEG },
      [`${ORIGIN}/img/2.png`]: { bytes: PNG },
    });
    const result = await download([
      product("1", "/img/1.webp"),
      product("2", "/img/2.png"),
    ]);
    expect(result).toMatchObject({ saved: 2, existing: 0, skipped: [] });
    expect((await readdir(dir)).sort()).toEqual(["fake-1.jpg", "fake-2.png"]);
    expect(
      new Uint8Array(await readFile(path.join(dir, "fake-1.jpg"))),
    ).toEqual(JPEG);
  });

  it("does not save a page that is not an image, an image over 5 MB, or one robots.txt disallows", async () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(JPEG);
    const { download, fetch } = setup({
      [ROBOTS]: { body: "User-agent: *\nDisallow: /private/" },
      [`${ORIGIN}/img/html`]: { body: "<html>not found</html>" },
      [`${ORIGIN}/img/big`]: { bytes: big },
      [`${ORIGIN}/img/announced`]: {
        bytes: JPEG,
        headers: { "content-length": String(MAX_IMAGE_BYTES + 1) },
      },
      [`${ORIGIN}/private/x`]: { bytes: JPEG },
    });
    const result = await download([
      product("1", "/img/html"),
      product("2", "/img/big"),
      product("3", "/img/announced"),
      product("4", "/private/x"),
      product("5", null),
    ]);
    expect(result.saved).toBe(0);
    expect(result.skipped.map((s) => s.reason)).toEqual([
      "not a JPEG, PNG or WebP image",
      `larger than ${MAX_IMAGE_BYTES} bytes`,
      `larger than ${MAX_IMAGE_BYTES} bytes`,
      "disallowed by robots.txt",
      "no image URL",
    ]);
    expect(await readdir(dir)).toEqual([]);
    // The disallowed image was never requested.
    expect(fetch.calls.map((c) => c.url)).not.toContain(`${ORIGIN}/private/x`);
  });

  it("does not request an image that is already on disk", async () => {
    await writeFile(path.join(dir, "fake-1.webp"), WEBP);
    const { download, fetch } = setup({
      [ROBOTS]: { body: "" },
      [`${ORIGIN}/img/1`]: { bytes: JPEG },
    });
    const result = await download([product("1", "/img/1")]);
    expect(result).toMatchObject({ saved: 0, existing: 1 });
    expect(fetch.calls).toEqual([]);
  });

  it("asks for images, keeps the 3 s rate limit and does not follow redirects", async () => {
    const { download, fetch } = setup({
      [ROBOTS]: { body: "" },
      [`${ORIGIN}/img/1`]: { bytes: JPEG },
      [`${ORIGIN}/img/2`]: { status: 302 },
    });
    const result = await download([
      product("1", "/img/1"),
      product("2", "/img/2"),
    ]);
    expect(result.skipped.map((s) => s.reason)).toEqual(["HTTP 302"]);
    expect(fetch.calls.map((c) => c.at)).toEqual([0, 3000, 6000]);
    expect(fetch.calls.slice(1).map((c) => c.accept)).toEqual([
      "image/webp,image/jpeg,image/png",
      "image/webp,image/jpeg,image/png",
    ]);
    expect(fetch.calls.slice(1).map((c) => c.redirect)).toEqual([
      "manual",
      "manual",
    ]);
  });
});
