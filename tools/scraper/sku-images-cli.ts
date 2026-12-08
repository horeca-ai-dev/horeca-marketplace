/**
 * Photos for the generated seed products, by SKU (issue 313): from the shops, or freely licensed from Wikimedia
 * Commons — run from the repository root:
 *
 *   pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com              every SKU without an image
 *   pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com --sku GO-1001  only these, replaced
 *   pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com --sku GO-1001 --candidates
 *   pnpm exec tsx tools/scraper/sku-images-cli.ts --sheet-only                             no requests at all
 *   pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com --list https://commons.wikimedia.org/wiki/Category:…
 *
 * Reads tools/scraper/sku-images.tsv, writes `<out>/<SKU>.<ext>`, `<out>/sources.json` and `<out>/contact-sheet.html`
 * (`<out>` = .seed-private/images, git- and docker-ignored). `--candidates` downloads nothing: it lists the products
 * of each chosen SKU's listing, to write a better match. `--list` prints the files and sub-categories of one Wikimedia
 * Commons category page (a line can name a Commons file page instead of a listing). See README.md for the rules.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  createPoliteClient,
  PRODUCT_TOKEN,
  userAgent,
  type FetchLike,
} from "./client";
import { renderContactSheet } from "./contact-sheet";
import { MAX_PAGES_PER_LISTING } from "./crawl";
import { isContact, MIN_DELAY_MS } from "./options";
import { realClock } from "./rate-limit";
import { COMMONS_ORIGIN, parseCommonsCategory } from "./sources/commons";
import {
  createPageReader,
  downloadSkuImages,
  emptyManifest,
  imageFilesBySku,
  MANIFEST_FILE,
  manifestSchema,
  matches,
  parseMapping,
  type SkuLine,
  type SkuManifest,
} from "./sku-images";
import { kips } from "./sources/kips";
import { tehnomax } from "./sources/tehnomax";
import type { Source } from "./types";

const SOURCE_BY_ORIGIN = new Map<string, Source>(
  [tehnomax, kips].map((s) => [new URL(s.listings[0]!.url).origin, s]),
);

function fail(message: string): never {
  console.error(`sku-images: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      contact: { type: "string" },
      map: { type: "string", default: "tools/scraper/sku-images.tsv" },
      out: { type: "string", default: ".seed-private/images" },
      sku: { type: "string" },
      "delay-ms": { type: "string", default: String(MIN_DELAY_MS) },
      candidates: { type: "boolean", default: false },
      list: { type: "string" },
      "sheet-only": { type: "boolean", default: false },
    },
  });

  const parsed = parseMapping(
    await readFile(values.map, "utf8").catch(() =>
      fail(`${values.map} cannot be read`),
    ),
    new Set(SOURCE_BY_ORIGIN.keys()),
  );
  if (parsed.errors.length > 0)
    fail(`${values.map}:\n  ${parsed.errors.join("\n  ")}`);
  const lines = parsed.lines;

  let only: Set<string> | null = null;
  if (values.sku !== undefined) {
    only = new Set(
      values.sku
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const unknown = [...only].filter(
      (sku) => !lines.some((l) => l.sku === sku),
    );
    if (unknown.length > 0)
      fail(`--sku: not in the mapping: ${unknown.join(", ")}`);
  }

  const outDir = path.resolve(values.out);
  await mkdir(outDir, { recursive: true });
  const manifestPath = path.join(outDir, MANIFEST_FILE);
  const manifest = await readManifest(manifestPath);
  const log = (message: string) =>
    console.log(`${new Date().toISOString()} ${message}`);

  if (!values["sheet-only"]) {
    const contact = values.contact?.trim() ?? "";
    if (!isContact(contact)) {
      fail(
        "--contact <e-mail or https URL> is required (sent in the User-Agent)",
      );
    }
    const delayMs = Number(values["delay-ms"]);
    if (!Number.isInteger(delayMs) || delayMs < MIN_DELAY_MS) {
      fail(`--delay-ms must be a whole number, at least ${MIN_DELAY_MS}`);
    }
    const client = createPoliteClient({
      fetch: fetch as FetchLike,
      userAgent: userAgent(contact),
      productToken: PRODUCT_TOKEN,
      minDelayMs: delayMs,
      clock: realClock,
      log,
    });
    const read = createPageReader(client, SOURCE_BY_ORIGIN);

    if (values.list !== undefined) {
      const url = new URL(values.list);
      if (
        url.origin !== COMMONS_ORIGIN ||
        !url.pathname.startsWith("/wiki/Category:")
      ) {
        fail("--list takes a Wikimedia Commons category page");
      }
      const got = await client.get(url.href);
      if (!got.ok) fail(`${url.href}: ${got.reason}`);
      const { files, categories } = parseCommonsCategory(got.body, url.href);
      for (const c of categories) console.log(`  category  ${decodeURI(c)}`);
      for (const f of files) console.log(`  file      ${decodeURI(f)}`);
      log(`done: ${client.requestCount()} requests sent, nothing saved`);
      return;
    }

    if (values.candidates) {
      if (!only) fail("--candidates needs --sku");
      await printCandidates(
        lines.filter((l) => only.has(l.sku)),
        read,
      );
      log(`done: ${client.requestCount()} requests sent, nothing saved`);
      return;
    }
    const result = await downloadSkuImages(lines, {
      client,
      read,
      sourceByOrigin: SOURCE_BY_ORIGIN,
      dir: outDir,
      manifest,
      only,
      log,
    });
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    log(
      `images: ${result.saved} saved, ${result.existing} already there, ${result.failed} failed; ` +
        `${client.requestCount()} requests sent`,
    );
  }

  const sheet = path.join(outDir, "contact-sheet.html");
  await writeFile(
    sheet,
    renderContactSheet(
      lines,
      manifest,
      await imageFilesBySku(outDir),
      new Date(),
    ),
  );
  console.log(`contact sheet: ${sheet}`);
}

async function readManifest(file: string): Promise<SkuManifest> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return emptyManifest(); // the first run
  }
  const parsed = manifestSchema.safeParse(JSON.parse(text));
  if (!parsed.success) fail(`${file} is not this tool's manifest`);
  return parsed.data;
}

/** Every product on each line's listing pages, with `*` where the line's match fits (taken products not checked). */
async function printCandidates(
  lines: SkuLine[],
  read: ReturnType<typeof createPageReader>,
): Promise<void> {
  for (const line of lines) {
    console.log(`\n${line.sku}  ${line.name}`);
    if (line.page === null || new URL(line.page).origin === COMMONS_ORIGIN) {
      console.log(
        line.page === null ? "  no listing (-)" : `  file page ${line.page}`,
      );
      continue;
    }
    let url: string | null = line.page;
    for (let n = 0; url !== null && n < MAX_PAGES_PER_LISTING; n += 1) {
      const result = await read(url);
      if (!result.ok) {
        console.log(`  ${url}: ${result.reason}`);
        break;
      }
      for (const p of result.page.products) {
        const fits =
          line.match.pin === null
            ? matches(p.name, line.match)
            : p.sourceId === line.match.pin;
        console.log(
          `  ${fits ? "*" : " "} #${p.sourceId}  ${p.name}${p.imageUrl ? "" : "  (no image)"}`,
        );
      }
      const next = result.page.nextUrl;
      url =
        next !== null && new URL(next).origin === new URL(line.page).origin
          ? next
          : null;
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
