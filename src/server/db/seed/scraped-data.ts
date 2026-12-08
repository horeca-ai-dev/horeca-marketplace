/**
 * Scraped products → seed products (D13-A3, decision 012 §9). PURE: files in, seed data out — no I/O (scraped.ts reads
 * the files), no database. The scraped data itself lives only in `.seed-private/` and is never committed; this file
 * knows the scraper's OUTPUT FORMAT (tools/scraper/README.md → Output), not its content.
 *
 * Rules:
 *   - Supplier by the product's top-level category: our FICTIONAL demo suppliers carry the products — no supplier is
 *     created and no shop name appears anywhere (bar / refrigeration → Gastro Oprema, tableware → Stolni Servis).
 *   - SKU = supplier prefix + source letter + the shop's id (`GO-T12345`): stable across re-scrapes, never one of the
 *     generated SKUs (`GO-1001`), and the letter does not name the shop.
 *   - Price: the shop's price INCLUDES VAT; the net price is derived in money.ts. VAT 21 % (verify). The price is for
 *     the item the listing sells — a set when the name says so: unit `pack`, `pack_qty` from "N/1" (verify).
 *   - Attributes only from what the NAME says (keywords, sizes). Nothing is invented: a product whose required
 *     attributes the name does not give is SKIPPED with a reason, and the seed logs it.
 *   - Every product is checked with the same two schemas the product services use (shared product schema +
 *     category attribute schema) before the seed tries to create it, so one bad product never aborts the seed.
 *   - Complete products only (issue 313): when the seed passes the image files it found, a product without one is
 *     SKIPPED (`no image file`). Production passes none — the shops' photos are not used there — and keeps the dummies.
 */
import { z } from "zod";
import { createProductSchema } from "@/lib/schemas/product";
import { attributeValuesSchema } from "@/server/domain/attributes";
import { netFromGrossCents } from "@/server/domain/money";
import { flattenCategories, seedDefinitionsOf } from "./catalogue-data";
import {
  DEMO_VAT_RATE_BPS,
  toCreateProductInput,
  type ProductSeed,
} from "./product-data";

// ── Input: the scraper's output (tools/scraper/types.ts; repeated here because tools/ is not in the image) ──

const scrapedProductSchema = z.object({
  source: z.string().min(1),
  // Letters and digits only, so the SKU built from it is always valid.
  sourceId: z.string().regex(/^[A-Za-z0-9]{1,20}$/),
  name: z.string(),
  brand: z.string().nullable(),
  grossPriceCents: z.number().int().min(0),
  currency: z.literal("EUR"),
  categoryHint: z.string().nullable(),
});

/** One `<source>.json` file. Other keys (`scrapedAt`, `skipped`, a product's URLs) are ignored. */
export const scrapedFileSchema = z.object({
  source: z.string().min(1),
  products: z.array(scrapedProductSchema),
});
export type ScrapedFile = z.infer<typeof scrapedFileSchema>;
type ScrapedProduct = z.infer<typeof scrapedProductSchema>;

/** The image file's name without extension, as the scraper writes it (tools/scraper/images.ts → imageBaseName). */
export const scrapedImageKey = (
  p: Pick<ScrapedProduct, "source" | "sourceId">,
) => `${p.source}-${p.sourceId}`;

// ── Mapping tables ──

/** One letter per source in the SKU. A source that is not listed here is skipped (product by product). */
const SOURCE_LETTER: Record<string, string> = { tehnomax: "T", kips: "K" };

/** Top-level category → the demo supplier (demo-data.ts key) that sells it, and its SKU prefix (as in stock-data.ts). */
const SUPPLIER_BY_ROOT: Record<string, { key: string; prefix: string }> = {
  bar: { key: "supplier-a", prefix: "GO" },
  refrigeration: { key: "supplier-a", prefix: "GO" },
  tableware: { key: "supplier-b", prefix: "SS" },
};

// ── Reading the name ──

/** Upper case without diacritics, so `Čaša` and `CASA` match the same keyword. */
function plain(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[Đđ]/g, "D")
    .toUpperCase();
}

const has = (text: string, ...words: string[]) =>
  words.some((w) => new RegExp(`(^|[^A-Z])${w}`).test(text));

/** "27,5" → 27.5 (a size, not money). */
const decimal = (text: string) => Number(text.replace(",", "."));

/** Every volume in the name, in ml: "2,1l", "530ml", "30CL", "1.7 L". */
export function volumesMl(text: string): number[] {
  return [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(ML|CL|L)(?![A-Z])/g)].map(
    ([, n, unit]) =>
      Math.round(decimal(n!) * (unit === "ML" ? 1 : unit === "CL" ? 10 : 1000)),
  );
}

/** The first size in cm, in mm: "27,5CM" → 275. */
export function diameterMm(text: string): number | undefined {
  const m = /(\d+(?:[.,]\d+)?)\s*CM(?![A-Z])/.exec(text);
  return m ? Math.round(decimal(m[1]!) * 10) : undefined;
}

/** "SET 7/1", "6/1" → a pack (with its piece count when the name gives one). */
export function packOf(text: string): { pack: boolean; qty?: number } {
  const m = /(\d+)\s*\/\s*1(?!\d)/.exec(text);
  if (m) return { pack: true, qty: Number(m[1]) };
  return { pack: has(text, "SET") };
}

type Attributes = Record<string, string | number | boolean>;

/** What the name says about the attributes of its leaf. Missing values stay missing (the schema check skips it). */
function attributesFromName(
  leaf: string,
  text: string,
  brand: string,
): Attributes {
  const a: Attributes = {};
  const first = <T>(pairs: [boolean, T][]) => pairs.find(([hit]) => hit)?.[1];
  const set = (key: string, value: string | number | undefined) => {
    if (value !== undefined) a[key] = value;
  };

  switch (leaf) {
    case "bar.blenders": {
      const ml = volumesMl(text);
      // The largest jar is the blender's; the smaller ones are cups.
      if (ml.length > 0) a.jar_volume_l = Math.max(...ml) / 1000;
      break;
    }
    case "bar.coffee_machines":
      // Domestic and portable espresso machines have one brew group.
      a.groups = 1;
      break;
    case "refrigeration.freezers": {
      set(
        "freezer_type",
        first([
          [has(text, "VERTIKALN", "USPRAVN"), "upright"],
          [has(text, "HORIZONTALN", "SKRINJ"), "chest"],
        ]),
      );
      const ml = volumesMl(text)[0];
      if (ml !== undefined) a.capacity_l = ml / 1000;
      break;
    }
    case "tableware.plates":
      set("material", first([[has(text, "PORCELAN"), "porcelain"]]));
      set("diameter_mm", diameterMm(text));
      set(
        "plate_type",
        first([
          [has(text, "PLITK"), "flat"],
          [has(text, "DUBOK"), "deep"],
          [has(text, "DEZERT", "DESERT"), "dessert"],
        ]),
      );
      break;
    case "tableware.glasses":
      set("material", first([[has(text, "CASA", "CASE", "CASIC"), "glass"]]));
      set("volume_ml", volumesMl(text)[0]);
      set(
        "glass_type",
        first([
          [has(text, "PIVO"), "beer"],
          [has(text, "VINO"), "wine"],
          [has(text, "VISKI", "KRATKA PICA", "RAKIJ"), "shot"],
          [has(text, "KOKTEL"), "cocktail"],
          [has(text, "VODU", "VODA"), "water"],
        ]),
      );
      break;
    case "tableware.cutlery":
      // "Inox" is stainless steel, in the name or in the brand.
      set(
        "material",
        first([[has(`${text} ${brand}`, "INOX"), "stainless_steel"]]),
      );
      set(
        "cutlery_type",
        first([
          [has(text, "SET", "KOMPLET"), "set"],
          [has(text, "KASICIC"), "teaspoon"],
          [has(text, "KASIK"), "spoon"],
          [has(text, "VILJUSK"), "fork"],
          [has(text, "NOZ"), "knife"],
        ]),
      );
      break;
  }
  return a;
}

// ── Output ──

export type SkippedScraped = {
  source: string;
  sourceId: string;
  name: string;
  /** Why it was not seeded: what is missing or invalid (attribute keys, or a rule). */
  reason: string;
};

export type ScrapedSeeds = {
  /** Demo supplier key → products, in the shape of DEMO_PRODUCTS. */
  products: Record<string, ProductSeed[]>;
  skipped: SkippedScraped[];
  /** Per source: how many were mapped and how many skipped. */
  counts: Record<string, { mapped: number; skipped: number }>;
  /** SKU → image key (`scrapedImageKey`), for every mapped product when image keys were given. */
  imageKeyBySku: Record<string, string>;
};

const ANY_CATEGORY_ID = "00000000-0000-4000-8000-000000000000";

function issuesOf(error: z.ZodError): string {
  return error.issues
    .map((i) => `${i.path.join(".") || "(product)"}: ${i.message}`)
    .join("; ");
}

/** Either a seed product or the reason it cannot be one. */
function toSeed(
  p: ScrapedProduct,
  leaves: ReadonlySet<string>,
): { supplier: string; seed: ProductSeed } | { reason: string } {
  const letter = SOURCE_LETTER[p.source];
  if (!letter) return { reason: `unknown source ${p.source}` };
  const leaf = p.categoryHint;
  if (!leaf || !leaves.has(leaf))
    return { reason: `category hint ${leaf ?? "(none)"} is not a leaf` };
  const supplier = SUPPLIER_BY_ROOT[leaf.split(".")[0]!];
  if (!supplier) return { reason: `no demo supplier sells ${leaf}` };

  const name = p.name.trim();
  const brand = p.brand?.trim() || null;
  const text = plain(name);
  const attributes = attributesFromName(leaf, text, plain(brand ?? ""));
  const pack = packOf(text);
  if (pack.qty !== undefined && leaf.startsWith("tableware."))
    attributes.pack_qty = pack.qty;

  const seed: ProductSeed = {
    sku: `${supplier.prefix}-${letter}${p.sourceId}`,
    category: leaf,
    name,
    brand,
    unit: pack.pack ? "pack" : "piece",
    minOrderQty: 1,
    orderStep: 1,
    basePriceCents: netFromGrossCents(p.grossPriceCents, DEMO_VAT_RATE_BPS),
    attributes,
  };

  // The same two checks as the product services (createProduct), so the seed never fails half-way.
  const product = createProductSchema.safeParse(
    toCreateProductInput(seed, ANY_CATEGORY_ID),
  );
  if (!product.success) return { reason: issuesOf(product.error) };
  const attrs = attributeValuesSchema(seedDefinitionsOf(leaf), {
    complete: true,
  }).safeParse(attributes);
  if (!attrs.success) return { reason: issuesOf(attrs.error) };

  return { supplier: supplier.key, seed };
}

/**
 * `imageKeys`: the image files there are (`scrapedImageKey`). Given = a product without one is skipped;
 * undefined = no image rule (production, where the shops' photos are not used).
 */
export function toScrapedSeeds(
  files: readonly ScrapedFile[],
  imageKeys?: ReadonlySet<string>,
): ScrapedSeeds {
  const leaves = new Set(
    flattenCategories()
      .filter((c) => c.isLeaf)
      .map((c) => c.path),
  );
  const out: ScrapedSeeds = {
    products: {},
    skipped: [],
    counts: {},
    imageKeyBySku: {},
  };
  const seen = new Set<string>();

  for (const file of files) {
    for (const p of file.products) {
      const count = (out.counts[p.source] ??= { mapped: 0, skipped: 0 });
      const result = toSeed(p, leaves);
      const skip = (reason: string) => {
        out.skipped.push({
          source: p.source,
          sourceId: p.sourceId,
          name: p.name,
          reason,
        });
        count.skipped += 1;
      };
      if ("reason" in result) {
        skip(result.reason);
        continue;
      }
      // A product listed twice (two listings, two pages) is seeded once.
      if (seen.has(result.seed.sku)) {
        skip(`duplicate of ${result.seed.sku}`);
        continue;
      }
      seen.add(result.seed.sku);
      if (imageKeys) {
        const key = scrapedImageKey(p);
        if (!imageKeys.has(key)) {
          skip("no image file");
          continue;
        }
        out.imageKeyBySku[result.seed.sku] = key;
      }
      (out.products[result.supplier] ??= []).push(result.seed);
      count.mapped += 1;
    }
  }
  return out;
}

/** The generated and the scraped products together (scraped ones after the generated ones, per supplier). */
export function mergeProductSeeds(
  ...lists: Record<string, ProductSeed[]>[]
): Record<string, ProductSeed[]> {
  const out: Record<string, ProductSeed[]> = {};
  for (const list of lists)
    for (const [key, products] of Object.entries(list))
      out[key] = [...(out[key] ?? []), ...products];
  return out;
}
