/**
 * The scraped-seed mapping (D13-A3) on FICTIONAL products in the scraper's output format — the real scraped data
 * stays in .seed-private/ and no test reads it.
 */
import { describe, expect, it } from "vitest";
import {
  diameterMm,
  mergeProductSeeds,
  packOf,
  scrapedFileSchema,
  scrapedImageKey,
  toScrapedSeeds,
  volumesMl,
  type ScrapedFile,
} from "./scraped-data";

let nextId = 9000;
function product(
  source: string,
  categoryHint: string | null,
  name: string,
  extra: { brand?: string | null; grossPriceCents?: number } = {},
) {
  return {
    source,
    sourceId: String(nextId++),
    name,
    brand: extra.brand === undefined ? "Primjer" : extra.brand,
    grossPriceCents: extra.grossPriceCents ?? 12100,
    currency: "EUR" as const,
    categoryHint,
  };
}

const file = (
  source: string,
  products: ReturnType<typeof product>[],
): ScrapedFile => ({ source, products });

describe("reading the name", () => {
  it("finds volumes in ml, cl and l, with a decimal comma or point", () => {
    expect(volumesMl("POSUDA 2,1L/ 1,8L/ 700ML")).toEqual([2100, 1800, 700]);
    expect(volumesMl("CASA 30CL")).toEqual([300]);
    expect(volumesMl("KANTA 1.7 L, 1200W")).toEqual([1700]);
    expect(volumesMl("BLENDER 220240V")).toEqual([]);
  });

  it("reads a diameter in cm as mm", () => {
    expect(diameterMm("TANJIR 27,5CM")).toBe(275);
    expect(diameterMm("TANJIR 19.5 CM")).toBe(195);
    expect(diameterMm("TANJIR")).toBeUndefined();
  });

  it("recognises a set, with its piece count from N/1", () => {
    expect(packOf("SET ZA KOLACE 6/1")).toEqual({ pack: true, qty: 6 });
    expect(packOf("CASICE SET")).toEqual({ pack: true });
    expect(packOf("TANJIR PLITKI")).toEqual({ pack: false });
  });
});

describe("toScrapedSeeds", () => {
  it("maps a product onto a fictional demo supplier with a source-letter SKU and the net price", () => {
    const p = product("tehnomax", "bar.coffee_machines", "Aparat Primjer X1", {
      grossPriceCents: 5525,
    });
    const { products, skipped, counts } = toScrapedSeeds([
      file("tehnomax", [p]),
    ]);
    expect(skipped).toEqual([]);
    expect(counts).toEqual({ tehnomax: { mapped: 1, skipped: 0 } });
    expect(products["supplier-a"]).toEqual([
      {
        sku: `GO-T${p.sourceId}`,
        category: "bar.coffee_machines",
        name: "Aparat Primjer X1",
        brand: "Primjer",
        unit: "piece",
        minOrderQty: 1,
        orderStep: 1,
        basePriceCents: 4566, // 55,25 € / 1,21, half-up
        attributes: { groups: 1 },
      },
    ]);
  });

  it("puts tableware with Stolni Servis and reads material, size and type from the name", () => {
    const plate = product(
      "kips",
      "tableware.plates",
      "Plitki tanjir 27 cm - Porcelan",
    );
    const glass = product(
      "kips",
      "tableware.glasses",
      "ČAŠA ZA PIVO PRIMJER 50 CL",
    );
    const spoon = product("kips", "tableware.cutlery", "KAŠIČICA PRIMJER", {
      brand: "InoxPrimjer",
    });
    const { products, skipped } = toScrapedSeeds([
      file("kips", [plate, glass, spoon]),
    ]);
    expect(skipped).toEqual([]);
    expect(products["supplier-b"]!.map((s) => [s.sku, s.attributes])).toEqual([
      [
        `SS-K${plate.sourceId}`,
        { material: "porcelain", diameter_mm: 270, plate_type: "flat" },
      ],
      [
        `SS-K${glass.sourceId}`,
        { material: "glass", volume_ml: 500, glass_type: "beer" },
      ],
      [
        `SS-K${spoon.sourceId}`,
        { material: "stainless_steel", cutlery_type: "teaspoon" },
      ],
    ]);
  });

  it("sells a set as a pack: the price is the set's, pack_qty from N/1", () => {
    const set = product(
      "kips",
      "tableware.glasses",
      "Čaše za vino Primjer 20 cl SET 6/1",
      {
        grossPriceCents: 1210,
      },
    );
    const [seed] = toScrapedSeeds([file("kips", [set])]).products[
      "supplier-b"
    ]!;
    expect(seed).toMatchObject({
      unit: "pack",
      basePriceCents: 1000,
      attributes: {
        material: "glass",
        volume_ml: 200,
        glass_type: "wine",
        pack_qty: 6,
      },
    });
  });

  it("skips what the name does not say, and says why — nothing is invented", () => {
    const iceMaker = product(
      "tehnomax",
      "bar.ice_makers",
      "LEDOMAT PRIMJER 12",
    );
    const plate = product(
      "kips",
      "tableware.plates",
      "DUBOKI TANJIR - PORCELAN",
    );
    const { products, skipped, counts } = toScrapedSeeds([
      file("tehnomax", [iceMaker]),
      file("kips", [plate]),
    ]);
    expect(products).toEqual({});
    expect(counts).toEqual({
      tehnomax: { mapped: 0, skipped: 1 },
      kips: { mapped: 0, skipped: 1 },
    });
    expect(skipped.map((s) => [s.sourceId, s.reason])).toEqual([
      [iceMaker.sourceId, expect.stringContaining("output_kg_24h")],
      [plate.sourceId, expect.stringContaining("diameter_mm")],
    ]);
  });

  it("with image files given, seeds only complete products: one without its image is skipped", () => {
    const withImage = product("tehnomax", "bar.blenders", "Blender A 1,5l");
    const without = product("tehnomax", "bar.blenders", "Blender B 2l");
    const { products, skipped, counts, imageKeyBySku } = toScrapedSeeds(
      [file("tehnomax", [withImage, without])],
      new Set([scrapedImageKey(withImage), "tehnomax-1"]),
    );
    const sku = `GO-T${withImage.sourceId}`;
    expect(products["supplier-a"]!.map((p) => p.sku)).toEqual([sku]);
    expect(imageKeyBySku).toEqual({ [sku]: `tehnomax-${withImage.sourceId}` });
    expect(skipped).toEqual([
      expect.objectContaining({
        sourceId: without.sourceId,
        reason: "no image file",
      }),
    ]);
    expect(counts).toEqual({ tehnomax: { mapped: 1, skipped: 1 } });
  });

  it("without image files (production), keeps the products and gives no image keys", () => {
    const p = product("tehnomax", "bar.blenders", "Blender C 1,5l");
    const result = toScrapedSeeds([file("tehnomax", [p])]);
    expect(result.products["supplier-a"]).toHaveLength(1);
    expect(result.imageKeyBySku).toEqual({});
  });

  it("skips an unknown source, a missing or non-leaf category, a value out of range and a duplicate", () => {
    const blender = product("tehnomax", "bar.blenders", "Blender Primjer 1,5l");
    const { products, skipped } = toScrapedSeeds([
      file("tehnomax", [
        product("drugi", "bar.blenders", "Blender 1,5l"),
        product("tehnomax", null, "Nešto"),
        product("tehnomax", "bar", "Bar"),
        product("tehnomax", "bar.blenders", "Blender Primjer 2x400ml"), // 0,4 l < 0,5 l
        blender,
        { ...blender },
      ]),
    ]);
    expect(products["supplier-a"]!.map((s) => s.sku)).toEqual([
      `GO-T${blender.sourceId}`,
    ]);
    expect(skipped.map((s) => s.reason)).toEqual([
      "unknown source drugi",
      "category hint (none) is not a leaf",
      "category hint bar is not a leaf",
      expect.stringContaining("jar_volume_l"),
      `duplicate of GO-T${blender.sourceId}`,
    ]);
  });

  it("keeps a missing brand as null", () => {
    const p = product("kips", "tableware.cutlery", "NOŽ PRIMJER INOX", {
      brand: null,
    });
    const [seed] = toScrapedSeeds([file("kips", [p])]).products["supplier-b"]!;
    expect(seed!.brand).toBeNull();
  });
});

describe("scrapedFileSchema", () => {
  it("accepts the scraper's output and ignores the keys it does not use", () => {
    const parsed = scrapedFileSchema.parse({
      source: "kips",
      scrapedAt: "2026-12-03T17:00:00.000Z",
      skipped: [],
      products: [
        {
          ...product("kips", "tableware.plates", "Tanjir"),
          url: "https://example.invalid/1",
        },
      ],
    });
    expect(parsed.products[0]).not.toHaveProperty("url");
  });

  it("refuses a source id that could not be part of a SKU", () => {
    expect(() =>
      scrapedFileSchema.parse({
        source: "kips",
        products: [{ ...product("kips", null, "x"), sourceId: "1,2" }],
      }),
    ).toThrow();
  });
});

describe("mergeProductSeeds", () => {
  it("appends the scraped products after the generated ones, per supplier", () => {
    const a = { sku: "A" } as never;
    const b = { sku: "B" } as never;
    const c = { sku: "C" } as never;
    expect(
      mergeProductSeeds(
        { "supplier-a": [a] },
        { "supplier-a": [b], "supplier-b": [c] },
      ),
    ).toEqual({ "supplier-a": [a, b], "supplier-b": [c] });
  });
});
