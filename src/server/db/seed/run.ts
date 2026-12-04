/**
 * The whole seed (D3-B1): catalogue reference data, the demo users and organizations, then the demo
 * products (D8-A3 — through the product services, as each supplier), their dummy images (D10-A4 — originals into
 * the bucket, sizes by the worker's image job), the demo contract (D8-A1 — through the contract services, as the
 * buyer and the supplier) and the demo orders (D12-B3 — through createOrder and transitionSubOrder, as the owners).
 * Called by the seed entry point (src/seed.ts) and by tests.
 *
 * The password rule is checked FIRST, before any connection is opened — so a refused production
 * seed touches nothing. The same for the scraped products (D13-A3, only when `scrapedDir` is set): they are read and
 * mapped before the first connection, so an unreadable directory stops the seed before it changes anything.
 * They SUPPLEMENT the generated products (same suppliers, own SKUs); what the names do not describe is skipped
 * and logged one line per product.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/env.core";
import { getLogger } from "@/server/logger";
import * as schema from "../schema";
import { seedAgreements, type AgreementSeedResult } from "./agreements";
import { seedCatalogue, type CatalogueSeedResult } from "./catalogue";
import { seedDemo, type DemoSeedResult } from "./demo";
import { seedOrders, type OrderSeedResult } from "./orders";
import {
  seedProductImages,
  type ProductImageSeedResult,
} from "./product-images";
import { DEMO_PRODUCTS, type ProductSeed } from "./product-data";
import { seedProducts, type ProductSeedResult } from "./products";
import { loadScrapedFiles } from "./scraped";
import {
  mergeProductSeeds,
  toScrapedSeeds,
  type ScrapedSeeds,
} from "./scraped-data";
import { seedSettings, type SettingsSeedResult } from "./settings";
import { resolveSeedPassword } from "./password";

export type SeedOptions = {
  appEnv: "local" | "staging" | "production";
  /** `SEED_DEMO_PASSWORD`; see resolveSeedPassword for what each environment accepts. */
  password: string | undefined;
  /** `SEED_SCRAPED_DIR`: also seed the scraped products from here (D13-A3). Unset = generated products only. */
  scrapedDir?: string;
};

export type ScrapedSeedResult = {
  /** Only when scrapedDir was given: per source, how many products were mapped and how many skipped. */
  scraped?: ScrapedSeeds["counts"];
};

export type SeedResult = CatalogueSeedResult &
  SettingsSeedResult &
  DemoSeedResult &
  ProductSeedResult &
  ProductImageSeedResult &
  AgreementSeedResult &
  OrderSeedResult &
  ScrapedSeedResult;

const log = getLogger("seed");

/** The generated products, plus the scraped ones when a directory is given. */
async function productData(scrapedDir: string | undefined): Promise<{
  data: Record<string, ProductSeed[]>;
  scraped?: ScrapedSeeds["counts"];
}> {
  if (scrapedDir === undefined) return { data: DEMO_PRODUCTS };
  const scraped = toScrapedSeeds(await loadScrapedFiles(scrapedDir));
  for (const s of scraped.skipped)
    log.warn(s, "scraped product skipped (the name does not describe it)");
  log.info({ scraped: scraped.counts }, "scraped products mapped");
  return {
    data: mergeProductSeeds(DEMO_PRODUCTS, scraped.products),
    scraped: scraped.counts,
  };
}

export async function runSeed(options: SeedOptions): Promise<SeedResult> {
  const password = resolveSeedPassword(options.appEnv, options.password);
  const { data, scraped } = await productData(options.scrapedDir);

  // horeca_owner: reference rows are not created by a user. (Better Auth uses the app pool itself.)
  const pool = new Pool({
    connectionString: env.DATABASE_MIGRATE_URL,
    application_name: "horeca-seed",
    max: 2,
  });
  try {
    const db = drizzle(pool, { schema });
    const catalogue = await db.transaction((tx) => seedCatalogue(tx));
    const settings = await db.transaction((tx) => seedSettings(tx));
    const demo = await seedDemo(db, password);
    // Not as the owner: each supplier's owner creates its products through the app login (withTx).
    const products = await seedProducts(db, data);
    // Originals into the bucket + `image.resize` jobs; the running worker writes the sizes (D10-A4).
    const images = await seedProductImages(db, data);
    const agreements = await seedAgreements(db);
    // After the contract: the hotel's direct orders need it.
    const demoOrders = await seedOrders(db);
    return {
      ...catalogue,
      ...settings,
      ...demo,
      ...products,
      ...images,
      ...agreements,
      ...demoOrders,
      ...(scraped && { scraped }),
    };
  } finally {
    await pool.end();
  }
}
