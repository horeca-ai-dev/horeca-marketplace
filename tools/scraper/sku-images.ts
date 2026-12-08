/**
 * Shop photos for the GENERATED seed products (issue 313): one image per SKU, from a category listing named in a
 * reviewable mapping file (sku-images.tsv), saved as `<dir>/<SKU>.<jpg|png|webp>` — the name the seed reads with
 * SEED_IMAGES_DIR. Names, SKUs and product data stay as they are; only the picture comes from the shop.
 *
 * Mapping line (tab-separated; `#` starts a comment line):
 *
 *   SKU <tab> our product name (for the reviewer only) <tab> listing URL, or `-` for none <tab> match
 *
 * `match` picks the product on the listing: words that must ALL appear in the shop's product name (case and
 * diacritics ignored), `-word` for a word that must not, `#12345` for one shop product id. Empty: the first product.
 * Within a run, and against earlier runs (the manifest), one shop product goes to one SKU only — so three ovens on
 * one listing get three different photos. Products without an image are never picked.
 *
 * Everything goes through the polite client (robots.txt, rate limit, User-Agent — client.ts); the bytes get the same
 * checks as the scraper's own images (images.ts: type from the first bytes, at most 5 MB). An existing file is only
 * replaced after the new one passed those checks.
 */
import { readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { PoliteClient } from "./client";
import { MAX_PAGES_PER_LISTING } from "./crawl";
import { imageBaseName, imageExtension, MAX_IMAGE_BYTES } from "./images";
import {
  chooseLicence,
  COMMONS_ORIGIN,
  isFilePage,
  needsCredit,
  parseCommonsFile,
} from "./sources/commons";
import type { ListingPage, Log, ParsedProduct, Source } from "./types";

export type Match = {
  include: string[];
  exclude: string[];
  /** A shop product id: this product and no other. */
  pin: string | null;
};

export type SkuLine = {
  sku: string;
  name: string;
  /** null: deliberately no source (`-`) — the product keeps the seed's dummy image. */
  page: string | null;
  match: Match;
};

/** Lower case, without diacritics (`Čaša` → `casa`, `đ` → `dj`), so a match does not depend on spelling. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/đ/g, "dj")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

const SKU = /^[A-Z0-9][A-Z0-9-]{0,39}$/;

export function parseMatch(text: string): Match {
  const match: Match = { include: [], exclude: [], pin: null };
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    if (/^#\w+$/.test(word)) match.pin = word.slice(1);
    else if (word.startsWith("-") && word.length > 1) {
      match.exclude.push(normalize(word.slice(1)));
    } else match.include.push(normalize(word));
  }
  return match;
}

/** The mapping file: its lines, or every problem with its line number. `origins` = the hosts we have parsers for. */
export function parseMapping(
  text: string,
  origins: ReadonlySet<string>,
): { lines: SkuLine[]; errors: string[] } {
  const lines: SkuLine[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, index) => {
    const at = `line ${index + 1}`;
    if (raw.trim() === "" || raw.startsWith("#")) return;
    const cells = raw.split("\t");
    if (cells.length < 3 || cells.length > 4) {
      errors.push(`${at}: expected 3 or 4 tab-separated cells`);
      return;
    }
    const [sku = "", name = "", page = "", match = ""] = cells.map((c) =>
      c.trim(),
    );
    if (!SKU.test(sku)) return void errors.push(`${at}: invalid SKU "${sku}"`);
    if (seen.has(sku)) return void errors.push(`${at}: ${sku} is listed twice`);
    seen.add(sku);
    if (page === "-") {
      lines.push({ sku, name, page: null, match: parseMatch("") });
      return;
    }
    let url: URL;
    try {
      url = new URL(page);
    } catch {
      return void errors.push(`${at}: "${page}" is not a URL (or "-")`);
    }
    if (url.origin === COMMONS_ORIGIN) {
      if (!isFilePage(url.href)) {
        return void errors.push(
          `${at}: a Commons line names a file page (/wiki/File:…)`,
        );
      }
      if (match !== "") {
        return void errors.push(`${at}: a Commons file page takes no match`);
      }
    } else if (url.protocol !== "https:" || !origins.has(url.origin)) {
      return void errors.push(`${at}: ${url.origin} is not a known shop`);
    }
    lines.push({ sku, name, page: url.href, match: parseMatch(match) });
  });
  return { lines, errors };
}

export function matches(productName: string, match: Match): boolean {
  const name = normalize(productName);
  return (
    match.include.every((word) => name.includes(word)) &&
    !match.exclude.some((word) => name.includes(word))
  );
}

/** The first product with an image that fits the match and is not taken (`taken`: `<source>-<sourceId>` keys). */
export function pick(
  products: readonly ParsedProduct[],
  match: Match,
  sourceId: string,
  taken: ReadonlySet<string>,
): ParsedProduct | null {
  return (
    products.find((p) => {
      if (!p.imageUrl) return false;
      if (match.pin !== null) return p.sourceId === match.pin;
      return (
        !taken.has(imageBaseName({ source: sourceId, sourceId: p.sourceId })) &&
        matches(p.name, match)
      );
    }) ?? null
  );
}

// ───────────── manifest: where each saved image came from (read by the contact sheet) ─────────────

const recordSchema = z.object({
  file: z.string(),
  source: z.string(),
  sourceId: z.string(),
  shopName: z.string(),
  productUrl: z.string(),
  imageUrl: z.string(),
  page: z.string(),
  savedAt: z.string(),
  /** Freely licensed photos (Wikimedia Commons) only: the credit their licence may require. */
  author: z.string().optional(),
  licence: z.string().optional(),
  licenceUrl: z.string().nullable().optional(),
});

export const manifestSchema = z.object({
  images: z.record(z.string(), recordSchema),
  failures: z.record(
    z.string(),
    z.object({
      page: z.string().nullable(),
      reason: z.string(),
      at: z.string(),
    }),
  ),
});

export type SkuManifest = z.infer<typeof manifestSchema>;
export const MANIFEST_FILE = "sources.json";
export const emptyManifest = (): SkuManifest => ({ images: {}, failures: {} });

const IMAGE_FILE = /^(.+)\.(jpe?g|png|webp)$/i;

/** SKU → its image file names in `dir` (normally one; the seed refuses two). */
export async function imageFilesBySku(
  dir: string,
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const name of (await readdir(dir)).sort()) {
    const sku = IMAGE_FILE.exec(name)?.[1];
    if (sku) out.set(sku, [...(out.get(sku) ?? []), name]);
  }
  return out;
}

// ───────────── reading listings ─────────────

export type PageReader = (
  url: string,
) => Promise<{ ok: true; page: ListingPage } | { ok: false; reason: string }>;

/** Reads a listing page once per run (several SKUs often share one listing) with the source of its host. */
export function createPageReader(
  client: PoliteClient,
  sourceByOrigin: ReadonlyMap<string, Source>,
): PageReader {
  const cache = new Map<string, ReturnType<PageReader>>();
  return (url) => {
    let result = cache.get(url);
    if (!result) {
      result = (async () => {
        const source = sourceByOrigin.get(new URL(url).origin);
        if (!source) return { ok: false, reason: "not a known shop" } as const;
        const got = await client.get(url);
        if (!got.ok) return got;
        return { ok: true, page: source.parseListing(got.body, url) } as const;
      })();
      cache.set(url, result);
    }
    return result;
  };
}

/** The listing's pages, from the first, until `found` says stop — at most MAX_PAGES_PER_LISTING, on one host. */
async function findOnListing<T>(
  read: PageReader,
  firstUrl: string,
  found: (products: ParsedProduct[]) => T | null,
): Promise<{ ok: true; value: T } | { ok: false; reason: string }> {
  const origin = new URL(firstUrl).origin;
  let url: string | null = firstUrl;
  for (let n = 0; url !== null && n < MAX_PAGES_PER_LISTING; n += 1) {
    const result = await read(url);
    if (!result.ok) return result;
    const value = found(result.page.products);
    if (value !== null) return { ok: true, value };
    const next: string | null = result.page.nextUrl;
    url = next !== null && new URL(next).origin === origin ? next : null;
  }
  return { ok: false, reason: "no product on the listing fits the match" };
}

// ───────────── the download ─────────────

export type SkuDownloadResult = {
  saved: number;
  existing: number;
  failed: number;
};

export async function downloadSkuImages(
  lines: readonly SkuLine[],
  options: {
    client: PoliteClient;
    read: PageReader;
    sourceByOrigin: ReadonlyMap<string, Source>;
    dir: string;
    /** Changed in place: a saved image gets a record, a failure a reason. */
    manifest: SkuManifest;
    /** null: every SKU without a file. A set: exactly these SKUs, replacing their files. */
    only: ReadonlySet<string> | null;
    log: Log;
    now?: () => Date;
  },
): Promise<SkuDownloadResult> {
  const { client, read, sourceByOrigin, dir, manifest, only, log } = options;
  const now = options.now ?? (() => new Date());
  const files = await imageFilesBySku(dir);
  const result: SkuDownloadResult = { saved: 0, existing: 0, failed: 0 };

  /** Shop products already used, by key → SKU (only records whose file is still there). */
  const takenBy = new Map<string, string>();
  for (const [sku, record] of Object.entries(manifest.images)) {
    if (files.get(sku)?.includes(record.file)) {
      takenBy.set(imageBaseName(record), sku);
    }
  }

  for (const line of lines) {
    const { sku, page } = line;
    if (only ? !only.has(sku) : files.has(sku)) {
      if (!only) result.existing += 1;
      continue;
    }
    if (page === null) continue;
    const fail = (reason: string) => {
      log(`skip ${sku}: ${reason}`);
      manifest.failures[sku] = { page, reason, at: now().toISOString() };
      result.failed += 1;
    };
    const taken = new Map([...takenBy].filter(([, owner]) => owner !== sku));
    const found = isFilePage(page)
      ? await commonsTarget(client, page, taken)
      : await listingTarget(read, sourceByOrigin, line, taken);
    if (!found.ok) {
      fail(found.reason);
      continue;
    }
    const target = found.value;
    const got = await client.getImage(target.imageUrl, MAX_IMAGE_BYTES);
    if (!got.ok) {
      fail(`image: ${got.reason}`);
      continue;
    }
    const extension = imageExtension(got.bytes);
    if (!extension) {
      fail("image: not a JPEG, PNG or WebP image");
      continue;
    }
    const file = `${sku}.${extension}`;
    await writeFile(path.join(dir, file), got.bytes);
    // Only now the old file goes — and any other type of it, since the seed refuses two files for one SKU.
    for (const old of files.get(sku) ?? []) {
      if (old !== file) await rm(path.join(dir, old), { force: true });
    }
    files.set(sku, [file]);
    for (const [key, owner] of takenBy) if (owner === sku) takenBy.delete(key);
    takenBy.set(imageBaseName(target), sku);
    manifest.images[sku] = {
      file,
      ...target,
      page,
      savedAt: now().toISOString(),
    };
    delete manifest.failures[sku];
    log(
      `saved ${file} ← ${target.source} ${target.sourceId} "${target.shopName}"`,
    );
    result.saved += 1;
  }
  return result;
}

// ───────────── what to download for one line ─────────────

/** The record of a saved image, without file, page and date. */
type Target = Omit<SkuManifest["images"][string], "file" | "page" | "savedAt">;
type Found = { ok: true; value: Target } | { ok: false; reason: string };

/** A shop listing: the first fitting product that no other SKU has. */
async function listingTarget(
  read: PageReader,
  sourceByOrigin: ReadonlyMap<string, Source>,
  line: SkuLine,
  taken: ReadonlyMap<string, string>,
): Promise<Found> {
  const source = sourceByOrigin.get(new URL(line.page!).origin);
  if (!source) return { ok: false, reason: "not a known shop" };
  const found = await findOnListing(read, line.page!, (products) =>
    pick(products, line.match, source.id, new Set(taken.keys())),
  );
  if (!found.ok) return found;
  const p = found.value;
  return {
    ok: true,
    value: {
      source: source.id,
      sourceId: p.sourceId,
      shopName: p.name,
      productUrl: p.url,
      imageUrl: p.imageUrl!,
    },
  };
}

/**
 * A Wikimedia Commons file page: its original, if a licence we accept covers it (CC0 / public domain first, CC BY or
 * CC BY-SA as fallback — sources/commons.ts), the page names an author, and the file is not over the size limit.
 */
async function commonsTarget(
  client: PoliteClient,
  page: string,
  taken: ReadonlyMap<string, string>,
): Promise<Found> {
  const got = await client.get(page);
  if (!got.ok) return got;
  const file = parseCommonsFile(got.body, page);
  if (!file)
    return { ok: false, reason: "no link to the original on the file page" };
  const owner = taken.get(
    imageBaseName({ source: "commons", sourceId: file.title }),
  );
  if (owner) return { ok: false, reason: `already the photo of ${owner}` };
  const licence = chooseLicence(file.licences);
  if (!licence) {
    const named = file.licences.map((l) => l.short).join(", ") || "none found";
    return { ok: false, reason: `licence not accepted: ${named}` };
  }
  if (needsCredit(licence) && !file.author) {
    return {
      ok: false,
      reason: `${licence.short} needs credit, but the page names no author`,
    };
  }
  if (file.sizeBytes !== null && file.sizeBytes > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      reason: `original larger than ${MAX_IMAGE_BYTES} bytes`,
    };
  }
  return {
    ok: true,
    value: {
      source: "commons",
      sourceId: file.title,
      shopName: file.title,
      productUrl: page,
      imageUrl: file.imageUrl,
      author: file.author,
      licence: licence.short,
      licenceUrl: licence.url,
    },
  };
}
