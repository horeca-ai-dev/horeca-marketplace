/**
 * Scraper entry point (D11-A3) — run from the repository root:
 *
 *   pnpm exec tsx tools/scraper/cli.ts --contact you@example.com
 *
 * Writes one JSON file per source into .seed-private/scraped/ (git- and docker-ignored).
 * See README.md for the options and the rules the tool follows.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  createPoliteClient,
  PRODUCT_TOKEN,
  userAgent,
  type FetchLike,
} from "./client";
import { crawlSource } from "./crawl";
import { realClock } from "./rate-limit";
import { kips } from "./sources/kips";
import { tehnomax } from "./sources/tehnomax";
import type { Source } from "./types";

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
  await mkdir(outDir, { recursive: true });

  for (const id of chosen) {
    const source = SOURCES[id];
    if (!source) continue;
    log(
      `source ${id}: up to ${limit} products, ${delayMs} ms between requests`,
    );
    const { products, skipped } = await crawlSource(source, {
      client,
      limit,
      log,
    });
    const file = path.join(outDir, `${id}.json`);
    await writeFile(
      file,
      JSON.stringify(
        { source: id, scrapedAt: new Date().toISOString(), skipped, products },
        null,
        2,
      ) + "\n",
    );
    log(`source ${id}: ${products.length} products → ${file}`);
  }
  log(`done: ${client.requestCount()} requests sent`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
