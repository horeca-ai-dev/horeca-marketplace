import { describe, expect, it } from "vitest";
import { z } from "zod";
import { VAT_RATE_OPTIONS_BPS } from "@/lib/products/product-form";
import { PRODUCT_UNITS } from "@/lib/schemas/product";
import { STOCK_BADGES } from "@/lib/schemas/search";
import {
  SAMPLE_IMAGES_MAX,
  SAMPLE_VARIANTS,
  parseSampleImageIds,
  readSampleVariant,
  sampleProduct,
} from "./product-detail-fixture";

const A = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e6f";
const B = "1c7a8d3f-6b2e-4d4c-8f9a-2b3c4d5e6f70";

describe("the sample ProductDetail", () => {
  for (const variant of SAMPLE_VARIANTS) {
    it(`${variant}: obeys the rules a real product obeys`, () => {
      const p = sampleProduct(variant);
      // The database CHECK `products_qty_rules`.
      expect(p.minOrderQty % p.orderStep).toBe(0);
      expect(Number.isInteger(p.basePriceCents)).toBe(true);
      expect(p.basePriceCents).toBeGreaterThan(0);
      expect(VAT_RATE_OPTIONS_BPS).toContain(p.vatRateBps);
      expect(PRODUCT_UNITS).toContain(p.unit);
      // The breadcrumb ends at the product's own (leaf) category.
      expect(p.categoryPath.at(-1)).toEqual({
        id: p.categoryId,
        name: p.categoryName,
      });
      for (const id of [
        p.id,
        ...p.categoryPath.map((c) => c.id),
        ...p.images.map((i) => i.imageId),
      ]) {
        expect(z.uuid().safeParse(id).success, id).toBe(true);
      }
    });
  }

  it("has one sample per stock badge of the contract, showing that badge", () => {
    for (const stock of STOCK_BADGES) {
      expect(sampleProduct(stock).stock).toBe(stock);
    }
  });

  it("falls back to the first variant for an unknown name", () => {
    expect(readSampleVariant("bare")).toBe("bare");
    expect(readSampleVariant("nope")).toBe("in_stock");
    expect(readSampleVariant(undefined)).toBe("in_stock");
  });
});

describe("parseSampleImageIds (?images=)", () => {
  it("takes uuids, in order", () => {
    expect(parseSampleImageIds(`${A},${B}`)).toEqual([A, B]);
    expect(parseSampleImageIds(` ${A.toUpperCase()} , ${B}`)).toEqual([A, B]);
  });

  it("ignores everything that is not a uuid", () => {
    expect(
      parseSampleImageIds(`../../api/health,${A},,<script>,123,${A}x`),
    ).toEqual([A]);
    expect(parseSampleImageIds("")).toEqual([]);
    expect(parseSampleImageIds(undefined)).toEqual([]);
  });

  it("drops repeats and stops at the cap", () => {
    expect(parseSampleImageIds(`${A},${A},${B}`)).toEqual([A, B]);
    const many = Array.from(
      { length: 20 },
      (_, i) =>
        `0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e${String(i).padStart(2, "0")}`,
    );
    expect(parseSampleImageIds(many.join(","))).toEqual(
      many.slice(0, SAMPLE_IMAGES_MAX),
    );
  });

  it("replaces the sample's photos only when ids were given", () => {
    expect(sampleProduct("in_stock", []).images).toHaveLength(4);
    expect(sampleProduct("bare", [A, B]).images.map((i) => i.imageId)).toEqual([
      A,
      B,
    ]);
  });
});
