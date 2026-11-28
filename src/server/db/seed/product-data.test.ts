/**
 * The generated demo products (D8-A3) are valid BEFORE they reach the database: each one passes the shared
 * product schema and the attribute schema generated from its category's definitions — the same two checks
 * the product services run. No database needed.
 */
import { describe, expect, it } from "vitest";
import { createProductSchema } from "@/lib/schemas/product";
import {
  attributeValuesSchema,
  type AttributeDefinition,
} from "@/server/domain/attributes";
import { flattenCategories } from "./catalogue-data";
import { DEMO_ORGS } from "./demo-data";
import {
  DEMO_PRODUCTS,
  demoProductStatus,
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

/** The definitions a leaf really has: its own and its ancestors' (what `loadAttributeDefinitions` returns). */
function definitionsOf(path: string): AttributeDefinition[] {
  const parts = path.split(".");
  return parts.flatMap((_, i) => {
    const ancestor = flat.find(
      (c) => c.path === parts.slice(0, i + 1).join("."),
    );
    return (ancestor?.attributes ?? []).map((a) => ({
      key: a.key,
      label: a.label,
      type: a.type,
      unit: a.unit ?? null,
      required: a.required,
      options: a.options ?? null,
      minValue: a.min === undefined ? null : String(a.min),
      maxValue: a.max === undefined ? null : String(a.max),
      isActive: true,
    }));
  });
}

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
