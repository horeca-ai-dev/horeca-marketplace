/** Shop photos by SKU (issue 313): fake fetch, fake clock, a temporary directory — no network, no .seed-private/. */
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPoliteClient, PRODUCT_TOKEN, userAgent } from "./client";
import { renderContactSheet } from "./contact-sheet";
import {
  createPageReader,
  downloadSkuImages,
  emptyManifest,
  imageFilesBySku,
  matches,
  parseMapping,
  parseMatch,
  pick,
  type SkuManifest,
} from "./sku-images";
import { fakeClock, fakeFetch, type FakeResponse } from "./testing";
import type { ParsedProduct, Source } from "./types";

const ORIGIN = "https://shop.example";
const LISTING = `${ORIGIN}/glasses`;
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A fake source: the listing body is JSON `{ products, next }`. */
const shop: Source = {
  id: "shop",
  listings: [{ url: LISTING, categoryHint: null }],
  parseListing: (body) => {
    const page = JSON.parse(body) as {
      products: ParsedProduct[];
      next?: string;
    };
    return { products: page.products, rejected: 0, nextUrl: page.next ?? null };
  },
};
const ORIGINS = new Set([ORIGIN]);

const product = (
  sourceId: string,
  name: string,
  image = true,
): ParsedProduct => ({
  sourceId,
  name,
  brand: null,
  url: `${ORIGIN}/p/${sourceId}`,
  imageUrl: image ? `${ORIGIN}/img/${sourceId}.webp` : null,
  grossPriceCents: 100,
});
const listing = (products: ParsedProduct[], next?: string): FakeResponse => ({
  body: JSON.stringify({ products, next }),
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "horeca-sku-images-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function setup(pages: Record<string, FakeResponse | Error>) {
  const clock = fakeClock();
  const fetch = fakeFetch(clock, {
    [`${ORIGIN}/robots.txt`]: { body: "" },
    "https://commons.wikimedia.org/robots.txt": {
      body: "User-agent: *\nDisallow: /w/",
    },
    "https://upload.wikimedia.org/robots.txt": { body: "" },
    ...pages,
  });
  const log = () => {};
  const client = createPoliteClient({
    fetch,
    userAgent: userAgent("someone@example.com"),
    productToken: PRODUCT_TOKEN,
    minDelayMs: 3000,
    clock,
    log,
  });
  const sourceByOrigin = new Map([[ORIGIN, shop]]);
  const manifest: SkuManifest = emptyManifest();
  const run = (mapping: string, only: Set<string> | null = null) => {
    const { lines, errors } = parseMapping(mapping, ORIGINS);
    expect(errors).toEqual([]);
    return downloadSkuImages(lines, {
      client,
      read: createPageReader(client, sourceByOrigin),
      sourceByOrigin,
      dir,
      manifest,
      only,
      log,
      now: () => new Date("2026-12-08T12:00:00Z"),
    });
  };
  return { run, fetch, manifest };
}

describe("parseMapping", () => {
  it("reads SKU, name, listing and match; skips comments and blank lines; `-` means no source", () => {
    const { lines, errors } = parseMapping(
      `# header\n\nAB-1\tČaša\t${LISTING}\tvodu -vino #7\nAB-2\tNož\t-\n`,
      ORIGINS,
    );
    expect(errors).toEqual([]);
    expect(lines).toEqual([
      {
        sku: "AB-1",
        name: "Čaša",
        page: LISTING,
        match: { include: ["vodu"], exclude: ["vino"], pin: "7" },
      },
      {
        sku: "AB-2",
        name: "Nož",
        page: null,
        match: { include: [], exclude: [], pin: null },
      },
    ]);
  });

  it("reports every bad line with its number", () => {
    const { errors } = parseMapping(
      [
        `AB-1\tx\t${LISTING}`,
        `AB-1\tx\t${LISTING}`,
        `ab 2\tx\t${LISTING}`,
        "AB-3\tx\thttps://other.example/a",
        `AB-4\tx\t${LISTING.replace("https", "http")}`,
        "AB-5\tx\tnot a url",
        "AB-6\tonly two",
      ].join("\n"),
      ORIGINS,
    );
    expect(errors).toEqual([
      "line 2: AB-1 is listed twice",
      'line 3: invalid SKU "ab 2"',
      "line 4: https://other.example is not a known shop",
      "line 5: http://shop.example is not a known shop",
      'line 6: "not a url" is not a URL (or "-")',
      "line 7: expected 3 or 4 tab-separated cells",
    ]);
  });
});

describe("matching", () => {
  it("ignores case and diacritics, and honours exclusions", () => {
    expect(matches("ČAŠA ZA CRVENO VINO", parseMatch("casa vino"))).toBe(true);
    expect(matches("Đak", parseMatch("djak"))).toBe(true);
    expect(matches("ČAŠA ZA BIJELO VINO", parseMatch("vino -bijelo"))).toBe(
      false,
    );
  });

  it("picks the first fitting product with an image that is not taken, or the pinned one", () => {
    const products = [
      product("1", "Čaša za vodu", false),
      product("2", "Čaša za vodu"),
      product("3", "Čaša za vodu"),
    ];
    expect(
      pick(products, parseMatch("vodu"), "shop", new Set())?.sourceId,
    ).toBe("2");
    expect(
      pick(products, parseMatch("vodu"), "shop", new Set(["shop-2"]))?.sourceId,
    ).toBe("3");
    expect(
      pick(products, parseMatch("#3"), "shop", new Set(["shop-3"]))?.sourceId,
    ).toBe("3");
    expect(pick(products, parseMatch("vino"), "shop", new Set())).toBeNull();
  });
});

describe("downloadSkuImages", () => {
  const mapping = `AB-1\tVoda 1\t${LISTING}\tvodu\nAB-2\tVoda 2\t${LISTING}\tvodu\nAB-3\tNone\t-\n`;

  it("reads a shared listing once, gives each SKU its own product, and names the file by the bytes", async () => {
    const { run, fetch, manifest } = setup({
      [LISTING]: listing([
        product("1", "Čaša za vodu"),
        product("2", "Čaša za vodu"),
      ]),
      [`${ORIGIN}/img/1.webp`]: { bytes: JPEG },
      [`${ORIGIN}/img/2.webp`]: { bytes: PNG },
    });
    expect(await run(mapping)).toEqual({ saved: 2, existing: 0, failed: 0 });
    expect((await readdir(dir)).sort()).toEqual(["AB-1.jpg", "AB-2.png"]);
    expect(fetch.calls.filter((c) => c.url === LISTING)).toHaveLength(1);
    expect(manifest.images["AB-2"]).toMatchObject({
      file: "AB-2.png",
      source: "shop",
      sourceId: "2",
      productUrl: `${ORIGIN}/p/2`,
    });
  });

  it("follows the listing's next page only while nothing fits", async () => {
    const { run, fetch } = setup({
      [LISTING]: listing(
        [product("1", "Čaša za vino")],
        `${ORIGIN}/glasses?page=2`,
      ),
      [`${ORIGIN}/glasses?page=2`]: listing([product("5", "Čaša za vodu")]),
      [`${ORIGIN}/img/5.webp`]: { bytes: JPEG },
    });
    await run(`AB-1\tVoda\t${LISTING}\tvodu\n`);
    expect(await readFile(path.join(dir, "AB-1.jpg"))).toEqual(
      Buffer.from(JPEG),
    );
    expect(fetch.calls.map((c) => c.url)).toContain(`${ORIGIN}/glasses?page=2`);
  });

  it("skips SKUs that have a file; never takes a product an earlier run gave another SKU", async () => {
    const { run, manifest } = setup({
      [LISTING]: listing([
        product("1", "Čaša za vodu"),
        product("2", "Čaša za vodu"),
      ]),
      [`${ORIGIN}/img/2.webp`]: { bytes: JPEG },
    });
    await writeFile(path.join(dir, "AB-1.webp"), "old");
    manifest.images["AB-1"] = {
      file: "AB-1.webp",
      source: "shop",
      sourceId: "1",
      shopName: "Čaša za vodu",
      productUrl: `${ORIGIN}/p/1`,
      imageUrl: `${ORIGIN}/img/1.webp`,
      page: LISTING,
      savedAt: "2026-12-01T00:00:00Z",
    };
    expect(await run(mapping)).toEqual({ saved: 1, existing: 1, failed: 0 });
    expect(manifest.images["AB-2"]?.sourceId).toBe("2");
  });

  it("with --sku replaces the file (another type included) only after the new one passed the checks", async () => {
    const { run, manifest } = setup({
      [LISTING]: listing([
        product("1", "Čaša za vodu"),
        product("9", "Čaša za vino"),
      ]),
      [`${ORIGIN}/img/1.webp`]: { bytes: PNG },
      [`${ORIGIN}/img/9.webp`]: { body: "<html>not an image</html>" },
    });
    await writeFile(path.join(dir, "AB-1.jpg"), "old");
    await writeFile(path.join(dir, "AB-2.jpg"), "old");
    const result = await run(
      `AB-1\tVoda\t${LISTING}\tvodu\nAB-2\tVino\t${LISTING}\tvino\n`,
      new Set(["AB-1", "AB-2"]),
    );
    expect(result).toEqual({ saved: 1, existing: 0, failed: 1 });
    expect((await readdir(dir)).sort()).toEqual(["AB-1.png", "AB-2.jpg"]);
    expect(await readFile(path.join(dir, "AB-2.jpg"), "utf8")).toBe("old");
    expect(manifest.failures["AB-2"]?.reason).toBe(
      "image: not a JPEG, PNG or WebP image",
    );
  });

  it("records a listing that robots.txt forbids, or where nothing fits, as a failure", async () => {
    const { run, manifest, fetch } = setup({
      [`${ORIGIN}/robots.txt`]: { body: "User-agent: *\nDisallow: /glasses" },
    });
    await run(`AB-1\tVoda\t${LISTING}\tvodu\n`);
    expect(manifest.failures["AB-1"]?.reason).toBe("disallowed by robots.txt");
    expect(fetch.calls.map((c) => c.url)).toEqual([`${ORIGIN}/robots.txt`]);
  });
});

describe("Wikimedia Commons lines", () => {
  const FILE_A =
    "https://commons.wikimedia.org/wiki/File:Primjer_servirka_01.jpg";
  const FILE_B =
    "https://commons.wikimedia.org/wiki/File:Primjer_servirka_02.jpg";
  const ORIGINAL =
    "https://upload.wikimedia.org/wikipedia/commons/a/ab/Primjer_servirka_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=original";
  const page = readFileSync(
    new URL("./fixtures/commons-file.html.txt", import.meta.url),
    "utf8",
  );

  it("accept a file page without a match; refuse a category page or a match", () => {
    expect(parseMapping(`AB-1\tSalveta\t${FILE_A}\n`, ORIGINS).errors).toEqual(
      [],
    );
    expect(
      parseMapping(
        "AB-1\tx\thttps://commons.wikimedia.org/wiki/Category:Napkins\nAB-2\tx\t" +
          `${FILE_A}\tsalveta\n`,
        ORIGINS,
      ).errors,
    ).toEqual([
      "line 1: a Commons line names a file page (/wiki/File:…)",
      "line 2: a Commons file page takes no match",
    ]);
  });

  it("save the original with author and the preferred licence, and never give one file to two SKUs", async () => {
    const { run, manifest } = setup({
      [FILE_A]: { body: page },
      [ORIGINAL]: { bytes: JPEG },
    });
    const result = await run(
      `AB-1\tSalveta\t${FILE_A}\nAB-2\tSalveta 2\t${FILE_A}\n`,
    );
    expect(result).toEqual({ saved: 1, existing: 0, failed: 1 });
    expect(manifest.images["AB-1"]).toMatchObject({
      file: "AB-1.jpg",
      source: "commons",
      sourceId: "File:Primjer_servirka_01.jpg",
      author: "Marko & Ana Primjer",
      licence: "CC BY 2.5",
      licenceUrl: "https://creativecommons.org/licenses/by/2.5/deed.en",
    });
    expect(manifest.failures["AB-2"]?.reason).toBe("already the photo of AB-1");
  });

  it.each([
    [
      "only GFDL",
      page.replace(/CC BY-SA 3\.0|CC BY 2\.5 /g, "GFDL"),
      "licence not accepted: GFDL, GFDL, GFDL",
    ],
    [
      "a credit licence without an author",
      page.replace(/id="fileinfotpl&#95;aut"/, 'id="x"'),
      "CC BY 2.5 needs credit, but the page names no author",
    ],
    [
      "an original over 5 MB",
      page.replace("1.5 MB", "6.2 MB"),
      `original larger than ${5 * 1024 * 1024} bytes`,
    ],
  ])(
    "refuse a file with %s, before requesting the image",
    async (_name, body, reason) => {
      const { run, manifest, fetch } = setup({ [FILE_B]: { body } });
      await run(`AB-1\tSalveta\t${FILE_B}\n`);
      expect(manifest.failures["AB-1"]?.reason).toBe(reason);
      expect(fetch.calls.some((c) => c.url.startsWith("https://upload."))).toBe(
        false,
      );
    },
  );
});

describe("renderContactSheet", () => {
  it("shows each SKU with its image and source, escapes shop text, and explains the missing ones", async () => {
    await writeFile(path.join(dir, "AB-1.jpg"), "x");
    await writeFile(path.join(dir, "AB-3.jpg"), "x");
    const { lines } = parseMapping(
      `AB-1\tVoda\t${LISTING}\tvodu\nAB-2\tVino\t${LISTING}\tvino\nAB-3\tNone\t-\nAB-4\tNew\t${LISTING}\n`,
      ORIGINS,
    );
    const manifest = emptyManifest();
    manifest.images["AB-1"] = {
      file: "AB-1.jpg",
      source: "shop",
      sourceId: "1",
      shopName: '<script>alert("x")</script>',
      productUrl: `${ORIGIN}/p/1?a=1&b=2`,
      imageUrl: `${ORIGIN}/img/1.webp`,
      page: LISTING,
      savedAt: "2026-12-08T12:00:00Z",
    };
    manifest.images["AB-3"] = {
      file: "AB-3.jpg",
      source: "commons",
      sourceId: "File:X.jpg",
      shopName: "File:X.jpg",
      productUrl: "https://commons.wikimedia.org/wiki/File:X.jpg",
      imageUrl: "https://upload.wikimedia.org/x.jpg",
      page: "https://commons.wikimedia.org/wiki/File:X.jpg",
      savedAt: "2026-12-08T12:00:00Z",
      author: "Ana <A>",
      licence: "CC BY-SA 4.0",
      licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    };
    manifest.failures["AB-2"] = {
      page: LISTING,
      reason: "HTTP 404",
      at: "2026-12-08T12:00:00Z",
    };
    const html = renderContactSheet(
      lines,
      manifest,
      await imageFilesBySku(dir),
      new Date("2026-12-08T12:00:00Z"),
    );
    expect(html).toContain("2 of 4 SKUs have an image");
    expect(html).toContain('<img src="AB-1.jpg"');
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain(`${ORIGIN}/p/1?a=1&amp;b=2`);
    expect(html).toContain("HTTP 404");
    expect(html).toContain(
      "the seed uses it — delete the file to keep the dummy",
    );
    expect(html).toContain("not downloaded yet");
    expect(html).toContain(
      'author: Ana &lt;A&gt; · licence: <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>',
    );
  });
});
