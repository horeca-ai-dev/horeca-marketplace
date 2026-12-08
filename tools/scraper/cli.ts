/**
 * Scraper entry point (D11-A3) — run from the repository root:
 *
 *   pnpm exec tsx tools/scraper/cli.ts --contact you@example.com
 *   pnpm exec tsx tools/scraper/cli.ts --contact you@example.com --images-only
 *
 * Writes one JSON file per source into .seed-private/scraped/ (git- and docker-ignored) and each product's image
 * into .seed-private/scraped/images/. `--images-only` crawls nothing: it reads the JSON files already there and
 * downloads only the images that are missing, so the products (and the seed's SKUs) stay exactly as they were.
 * See README.md for the options and the rules the tool follows.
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
import { crawlSource } from "./crawl";
import { downloadImages } from "./images";
import { realClock } from "./rate-limit";
import { kips } from "./sources/kips";
import { tehnomax } from "./sources/tehnomax";
import type { ScrapedProduct, Source } from "./types";

/** The delay can be raised with --delay-ms, never lowered. */
const MIN_DELAY_MS = 3000;
const MAX_LIMIT = 60;
const SOURCES: Record<string, Source> = { tehnomax, kips };

function fail(message: string): never {
  console.error(`scraper: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      contact: { type: "string" },
      source: { type: "string" },
      limit: { type: "string", default: "40" },
      "delay-ms": { type: "string", default: String(MIN_DELAY_MS) },
      out: { type: "string", default: ".seed-private/scraped" },
      "images-only": { type: "boolean", default: false },
    },
  });

  // An honest User-Agent needs a way to reach us; the address is given per run and never committed.
  const contact = values.contact?.trim() ?? "";
  if (!/^[\w.+-]+@[\w-]+(\.[\w-]+)+$|^https:\/\/[^\s()]+$/.test(contact)) {
    fail(
      "--contact <e-mail or https URL> is required (sent in the User-Agent)",
    );
  }
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    fail(`--limit must be a whole number from 1 to ${MAX_LIMIT}`);
  }
  const delayMs = Number(values["delay-ms"]);
  if (!Number.isInteger(delayMs) || delayMs < MIN_DELAY_MS) {
    fail(`--delay-ms must be a whole number, at least ${MIN_DELAY_MS}`);
  }
  const chosen = values.source ? [values.source] : Object.keys(SOURCES);
  for (const id of chosen) {
    if (!SOURCES[id]) {
      fail(`unknown --source "${id}" (${Object.keys(SOURCES).join(", ")})`);
    }
  }

  const log = (message: string) =>
    console.log(`${new Date().toISOString()} ${message}`);
  const client = createPoliteClient({
    fetch: fetch as FetchLike,
    userAgent: userAgent(contact),
    productToken: PRODUCT_TOKEN,
    minDelayMs: delayMs,
    clock: realClock,
    log,
  });

  const outDir = path.resolve(values.out);
  const imageDir = path.join(outDir, "images");
  await mkdir(imageDir, { recursive: true });

  for (const id of chosen) {
    const source = SOURCES[id];
    if (!source) continue;
    const file = path.join(outDir, `${id}.json`);
    let products: ScrapedProduct[];
    if (values["images-only"]) {
      products = await readProducts(file);
      log(`source ${id}: ${products.length} products read from ${file}`);
    } else {
      log(
        `source ${id}: up to ${limit} products, ${delayMs} ms between requests`,
      );
      const crawled = await crawlSource(source, { client, limit, log });
      products = crawled.products;
      await writeFile(
        file,
        JSON.stringify(
          {
            source: id,
            scrapedAt: new Date().toISOString(),
            skipped: crawled.skipped,
            products,
          },
          null,
          2,
        ) + "\n",
      );
      log(`source ${id}: ${products.length} products → ${file}`);
    }
    const images = await downloadImages(products, {
      client,
      dir: imageDir,
      log,
    });
    log(
      `source ${id}: images ${images.saved} saved, ${images.existing} already there, ` +
        `${images.skipped.length} skipped → ${imageDir}`,
    );
  }
  log(`done: ${client.requestCount()} requests sent`);
}

/** The products of an earlier run's file (only what the image download needs is checked). */
async function readProducts(file: string): Promise<ScrapedProduct[]> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(file, "utf8"));
  } catch {
    fail(
      `--images-only: ${file} cannot be read (run without --images-only first)`,
    );
  }
  const products = (json as { products?: unknown }).products;
  if (
    !Array.isArray(products) ||
    !products.every(
      (p: Partial<ScrapedProduct>) =>
        typeof p.source === "string" &&
        typeof p.sourceId === "string" &&
        /^[A-Za-z0-9]{1,20}$/.test(p.sourceId) &&
        (p.imageUrl === null || typeof p.imageUrl === "string"),
    )
  ) {
    fail(`--images-only: ${file} is not the scraper's output format`);
  }
  return products as ScrapedProduct[];
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
