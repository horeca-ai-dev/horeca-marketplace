/**
 * The whole seed (D3-B1): catalogue reference data, the demo users and organizations, then the demo
 * products (D8-A3 — through the product services, as each supplier), their dummy images (D10-A4 — originals into
 * the bucket, sizes by the worker's image job) and the demo contract (D8-A1 — through the contract services, as the
 * buyer and the supplier).
 * Called by the seed entry point (src/seed.ts) and by tests.
 *
 * The password rule is checked FIRST, before any connection is opened — so a refused production
 * seed touches nothing.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/env.core";
import * as schema from "../schema";
import { seedAgreements, type AgreementSeedResult } from "./agreements";
import { seedCatalogue, type CatalogueSeedResult } from "./catalogue";
import { seedDemo, type DemoSeedResult } from "./demo";
import {
  seedProductImages,
  type ProductImageSeedResult,
} from "./product-images";
import { seedProducts, type ProductSeedResult } from "./products";
import { seedSettings, type SettingsSeedResult } from "./settings";
import { resolveSeedPassword } from "./password";

export type SeedOptions = {
  appEnv: "local" | "staging" | "production";
  /** `SEED_DEMO_PASSWORD`; see resolveSeedPassword for what each environment accepts. */
  password: string | undefined;
};

export type SeedResult = CatalogueSeedResult &
  SettingsSeedResult &
  DemoSeedResult &
  ProductSeedResult &
  ProductImageSeedResult &
  AgreementSeedResult;

export async function runSeed(options: SeedOptions): Promise<SeedResult> {
  const password = resolveSeedPassword(options.appEnv, options.password);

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
    const products = await seedProducts(db);
    // Originals into the bucket + `image.resize` jobs; the running worker writes the sizes (D10-A4).
    const images = await seedProductImages(db);
    const agreements = await seedAgreements(db);
    return {
      ...catalogue,
      ...settings,
      ...demo,
      ...products,
      ...images,
      ...agreements,
    };
  } finally {
    await pool.end();
  }
}
