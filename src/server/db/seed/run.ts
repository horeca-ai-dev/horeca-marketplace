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
 *
 * Real product images (issue 313) are read here too, before the first connection: `SEED_SCRAPED_DIR/images/` (the
 * scraper's downloads; a scraped product without one is not seeded) and `SEED_IMAGES_DIR` (any seed product by SKU;
 * that file wins). Content decision: the shops' photos are for LOCAL AND STAGING ONLY — on production the seed refuses
 * to run while `SEED_SCRAPED_DIR/images/` exists or `SEED_IMAGES_DIR` is set, and seeds the scraped products with dummy
 * images as before.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/env.core";
import { getLogger } from "@/server/logger";
import * as schema from "../schema";
import { seedAgreements, type AgreementSeedResult } from "./agreements";
import { seedCatalogue, type CatalogueSeedResult } from "./catalogue";
import { seedDemo, type DemoSeedResult } from "./demo";
import { seedOrders, type OrderSeedResult } from "./orders";
import { seedPrices, type PriceSeedResult } from "./prices";
import {
  seedProductImages,
  type ProductImageSeedResult,
} from "./product-images";
import { loadImageFiles, type ImageFile, type ImageFiles } from "./image-files";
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
  /** `SEED_IMAGES_DIR`: product images by SKU (issue 313). Unset = none. */
  imagesDir?: string;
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
  PriceSeedResult &
  ScrapedSeedResult;

const log = getLogger("seed");

/** Logs the files that broke an upload rule; they count as missing. */
function logRejected(images: ImageFiles): void {
  for (const r of images.rejected)
    log.warn(r, "seed image file not used (upload rules)");
}

async function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}

/**
 * The generated products, plus the scraped ones when a directory is given, and the real image file per SKU.
 */
async function productData(options: SeedOptions): Promise<{
  data: Record<string, ProductSeed[]>;
  images: Map<string, ImageFile>;
  scraped?: ScrapedSeeds["counts"];
}> {
  const images = new Map<string, ImageFile>();
  // The SKU images are shop photos and CC BY / BY-SA photos from Wikimedia Commons that need a credits line the app
  // does not have (tools/scraper/sku-images.ts): local and staging only (issue 313).
  if (options.appEnv === "production" && options.imagesDir !== undefined) {
    throw new Error(
      "SEED_IMAGES_DIR is set: its photos (shops; Commons ones that need credit) are not used on production — unset it",
    );
  }
  if (options.imagesDir !== undefined) {
    const bySku = await loadImageFiles(options.imagesDir, "SEED_IMAGES_DIR");
    logRejected(bySku);
    for (const [sku, file] of bySku.files) images.set(sku, file);
  }
  if (options.scrapedDir === undefined) return { data: DEMO_PRODUCTS, images };

  const files = await loadScrapedFiles(options.scrapedDir);
  const scrapedImagesDir = path.join(options.scrapedDir, "images");
  let scraped: ScrapedSeeds;
  if (options.appEnv === "production") {
    // The shops' photos are for local and staging only (issue 313): never seed them on production.
    if (await exists(scrapedImagesDir)) {
      throw new Error(
        `${scrapedImagesDir} exists: the shops' photos are not used on production — copy only the .json files`,
      );
    }
    scraped = toScrapedSeeds(files);
  } else {
    const byKey = await loadImageFiles(
      scrapedImagesDir,
      "SEED_SCRAPED_DIR/images (run the scraper with --images-only)",
    );
    logRejected(byKey);
    scraped = toScrapedSeeds(files, new Set(byKey.files.keys()));
    for (const [sku, key] of Object.entries(scraped.imageKeyBySku)) {
      const file = byKey.files.get(key);
      if (file && !images.has(sku)) images.set(sku, file);
    }
  }
  for (const s of scraped.skipped) log.warn(s, "scraped product skipped");
  log.info({ scraped: scraped.counts }, "scraped products mapped");
  return {
    data: mergeProductSeeds(DEMO_PRODUCTS, scraped.products),
    images,
    scraped: scraped.counts,
  };
}

export async function runSeed(options: SeedOptions): Promise<SeedResult> {
  const password = resolveSeedPassword(options.appEnv, options.password);
  const { data, images: realImages, scraped } = await productData(options);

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
    // Originals into the bucket + `image.resize` jobs; the running worker writes the sizes (D10-A4, issue 313).
    const images = await seedProductImages(db, data, realImages);
    const agreements = await seedAgreements(db);
    // After the contract: the hotel's direct orders need it.
    const demoOrders = await seedOrders(db);
    // After the orders, so they keep their base prices (S1-B1: tiers + the hotel's own price at supplier A).
    const prices = await seedPrices(db);
    return {
      ...catalogue,
      ...settings,
      ...demo,
      ...products,
      ...images,
      ...agreements,
      ...demoOrders,
      ...prices,
      ...(scraped && { scraped }),
    };
  } finally {
    await pool.end();
  }
}
