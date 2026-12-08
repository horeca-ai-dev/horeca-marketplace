/**
 * The generated demo products (D8-A3) are valid BEFORE they reach the database: each one passes the shared
 * product schema and the attribute schema generated from its category's definitions — the same two checks
 * the product services run. No database needed.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createProductSchema } from "@/lib/schemas/product";
import { attributeValuesSchema } from "@/server/domain/attributes";
import { flattenCategories, seedDefinitionsOf } from "./catalogue-data";
import { DEMO_ORGS } from "./demo-data";
import {
  DEMO_PRODUCTS,
  DEMO_REDUCED_VAT_RATE_BPS,
  DEMO_VAT_RATE_BPS,
  demoProductStatus,
  demoVatRateBps,
  toCreateProductInput,
} from "./product-data";
import { DEFAULT_SETTINGS } from "./settings";
import { DEMO_STOCK } from "./stock-data";

const flat = flattenCategories();
const leaves = flat.filter((c) => c.isLeaf);
const supplierKeys = DEMO_ORGS.filter((o) => o.type === "supplier").map(
  (o) => o.key,
);
const all = Object.entries(DEMO_PRODUCTS).flatMap(([supplier, products]) =>
  products.map((product) => ({ supplier, product })),
);

const definitionsOf = (path: string) => seedDefinitionsOf(path, flat);

const ANY_CATEGORY_ID = "00000000-0000-4000-8000-000000000000";

describe("generated demo products", () => {
  it("exist for every demo supplier and for nobody else", () => {
    expect(Object.keys(DEMO_PRODUCTS).sort()).toEqual([...supplierKeys].sort());
  });

  it("have exactly the SKUs of the stock list, per supplier", () => {
    for (const key of supplierKeys) {
      expect(DEMO_PRODUCTS[key]!.map((p) => p.sku).sort()).toEqual(
        DEMO_STOCK[key]!.map((l) => l.sku).sort(),
      );
    }
  });

  it.each(all)(
    "$product.sku passes the shared product schema",
    ({ product }) => {
      const result = createProductSchema.safeParse(
        toCreateProductInput(product, ANY_CATEGORY_ID),
      );
      expect(result.error?.issues).toBeUndefined();
    },
  );

  it.each(all)(
    "$product.sku sits on a leaf and has valid, complete attributes",
    ({ product }) => {
      expect(leaves.map((c) => c.path)).toContain(product.category);
      const result = attributeValuesSchema(definitionsOf(product.category), {
        complete: true,
      }).safeParse(product.attributes);
      expect(result.error?.issues).toBeUndefined();
    },
  );

  it("use only VAT rates the platform allows", () => {
    const allowed = DEFAULT_SETTINGS.vat_rates_bps as number[];
    for (const { product } of all) {
      expect(allowed).toContain(
        toCreateProductInput(product, ANY_CATEGORY_ID).vatRateBps,
      );
    }
  });

  it("use the reduced rate only for milk, dairy and flour (decision 016)", () => {
    const reduced = all
      .filter(({ product }) => demoVatRateBps(product) !== DEMO_VAT_RATE_BPS)
      .map(({ product }) => product);
    expect(reduced.map((p) => p.sku)).toEqual([
      "DT-5003",
      "DT-5004",
      "DT-5005",
      "DT-5006",
    ]);
    for (const p of reduced) {
      expect(demoVatRateBps(p), p.sku).toBe(DEMO_REDUCED_VAT_RATE_BPS);
      expect(
        p.category === "food.dairy" || p.attributes.dry_goods_type === "flour",
        p.sku,
      ).toBe(true);
    }
    // And the other way round: no dairy product or flour at the standard rate.
    for (const { product: p } of all) {
      if (
        p.category === "food.dairy" ||
        p.attributes.dry_goods_type === "flour"
      ) {
        expect(demoVatRateBps(p), p.sku).toBe(DEMO_REDUCED_VAT_RATE_BPS);
      }
    }
  });

  it("give every leaf category at least two products", () => {
    for (const leaf of leaves) {
      const n = all.filter((x) => x.product.category === leaf.path).length;
      expect(n, leaf.path).toBeGreaterThanOrEqual(2);
    }
  });

  it("mix the statuses per supplier: mostly active, some draft, exactly one archived", () => {
    for (const key of supplierKeys) {
      const statuses = DEMO_PRODUCTS[key]!.map(demoProductStatus);
      const n = (s: string) => statuses.filter((x) => x === s).length;
      expect(n("archived"), key).toBe(1);
      expect(n("draft"), key).toBeGreaterThanOrEqual(1);
      expect(n("active"), key).toBeGreaterThan(statuses.length / 2);
    }
  });

  it("have one ACTIVE product per supplier that is out of stock in the mock", () => {
    for (const key of supplierKeys) {
      const outOfStock = new Set(
        DEMO_STOCK[key]!.filter((l) => l.startingQty === 0).map((l) => l.sku),
      );
      const visible = DEMO_PRODUCTS[key]!.filter(
        (p) => outOfStock.has(p.sku) && demoProductStatus(p) === "active",
      );
      expect(visible.length, key).toBeGreaterThanOrEqual(1);
    }
  });

  it("have unique names per supplier", () => {
    for (const key of supplierKeys) {
      const names = DEMO_PRODUCTS[key]!.map((p) => p.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });
});

describe("the SKU image mapping (issue 313, tools/scraper/sku-images.tsv)", () => {
  // Read as text: the scraper imports nothing from src/, and src/ imports nothing from tools/.
  const rows = readFileSync(
    new URL("../../../../tools/scraper/sku-images.tsv", import.meta.url),
    "utf8",
  )
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#"))
    .map((line) => line.split("\t"));

  it("has one line per generated product, in file order, with its current name", () => {
    expect(rows.map(([sku, name]) => [sku, name])).toEqual(
      all.map(({ product }) => [product.sku, product.name]),
    );
  });
});
