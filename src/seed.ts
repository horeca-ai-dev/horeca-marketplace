/**
 * Seed entry point (D3-B1) — `pnpm db:seed` locally; on the server `node dist/seed.mjs` from the same image.
 * Like src/migrate.ts: exits with code 1 on any failure. Safe to run again (it only adds what is missing).
 *
 * Creates the category tree and attribute definitions, the platform settings, the platform organization with its admin,
 * three approved demo suppliers, two buyers and the multi-organization user (README → Demo accounts), and
 * the suppliers' generated demo products (D8-A3; fictional — the same on every environment) with a generated dummy
 * image each (D10-A4: the original goes into the bucket, the running worker's image job writes the sizes).
 * With SEED_SCRAPED_DIR set it also adds the scraped products (D13-A3; data never committed, see run.ts), with their
 * own images on local and staging; SEED_IMAGES_DIR gives any seed product its image by SKU (issue 313).
 * Production refuses to run without a real SEED_DEMO_PASSWORD.
 */
import { assertEnv, env } from "@/env.core";
import { closeDb } from "@/server/db/client";
import { runSeed } from "@/server/db/seed/run";
import { stopWebBoss } from "@/server/jobs/boss";
import { getLogger } from "@/server/logger";

const log = getLogger("seed");

async function main() {
  assertEnv("seed");
  const result = await runSeed({
    appEnv: env.APP_ENV,
    password: env.SEED_DEMO_PASSWORD,
    scrapedDir: env.SEED_SCRAPED_DIR,
    imagesDir: env.SEED_IMAGES_DIR,
  });
  // What was ADDED this run — all zeros on a repeat.
  log.info(result, "seed done");
}

main()
  .catch((err: unknown) => {
    log.fatal({ err }, "seed failed");
    process.exitCode = 1;
  })
  // The product services enqueue search-sync jobs (D7-B1b), which opens the pg-boss sender: close it too, or the
  // process would not exit.
  .finally(async () => {
    await stopWebBoss();
    await closeDb();
  });
