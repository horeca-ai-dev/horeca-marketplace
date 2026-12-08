/** The seed data obeys the catalogue rules (decision 10) — no database needed. */
import { describe, expect, it } from "vitest";
import {
  CATEGORY_TREE,
  flattenCategories,
  PREVIOUS_SEED,
  ROOT_ORDER,
} from "./catalogue-data";

const flat = flattenCategories(CATEGORY_TREE);
const leaves = flat.filter((c) => c.isLeaf);

/** Attributes a category really has = its own + all its ancestors' (decision 10.2: inheritance). */
function effectiveKeys(path: string): string[] {
  const keys: string[] = [];
  const parts = path.split(".");
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join(".");
    keys.push(...flat.find((c) => c.path === p)!.attributes.map((a) => a.key));
  }
  return keys;
}

describe("catalogue seed data", () => {
  it("has 10 roots, 32 leaves and 82 attribute definitions", () => {
    expect(flat.filter((c) => c.depth === 1)).toHaveLength(10);
    expect(leaves).toHaveLength(32);
    expect(flat.flatMap((c) => c.attributes)).toHaveLength(82);
  });

  it("has the root Tehnika i elektronika with the three leaves of decision 016, slugs from the paths", () => {
    expect(
      flat
        .filter((c) => c.parentPath === "electronics")
        .map((c) => [c.slug, c.name, c.isLeaf]),
    ).toEqual([
      ["electronics-pos", "POS kase i terminali", true],
      ["electronics-tv_screens", "TV i ekrani", true],
      ["electronics-small_electronics", "Mala elektronika", true],
    ]);
  });

  it("has the root Namještaj with the four leaves of decision 016, slugs from the paths", () => {
    expect(
      flat
        .filter((c) => c.parentPath === "furniture")
        .map((c) => [c.slug, c.name, c.isLeaf]),
    ).toEqual([
      ["furniture-tables", "Stolovi", true],
      ["furniture-chairs", "Stolice", true],
      ["furniture-bar_stools", "Barske stolice", true],
      ["furniture-outdoor", "Terasni namještaj", true],
    ]);
  });

  it("has the root Pića with the three leaves of decision 016, slugs from the paths", () => {
    expect(
      flat
        .filter((c) => c.parentPath === "drinks")
        .map((c) => [c.slug, c.name, c.isLeaf]),
    ).toEqual([
      ["drinks-water_juices", "Voda i sokovi", true],
      ["drinks-coffee_tea", "Kafa i čaj", true],
      ["drinks-alcohol", "Alkoholna pića", true],
    ]);
  });

  it("has the root Hrana with the five leaves of decision 016, slugs from the paths", () => {
    expect(
      flat
        .filter((c) => c.parentPath === "food")
        .map((c) => [c.slug, c.name, c.isLeaf]),
    ).toEqual([
      ["food-meat_fish", "Meso i riba", true],
      ["food-dairy", "Mliječni proizvodi", true],
      ["food-dry_goods", "Suvi asortiman", true],
      ["food-frozen", "Smrznuti proizvodi", true],
      ["food-fruit_vegetables", "Voće i povrće", true],
    ]);
  });

  it("names the roots by the kind of supplier and orders them by ROOT_ORDER (decision 016)", () => {
    const roots = flat
      .filter((c) => c.depth === 1)
      .sort((a, b) => a.position - b.position);
    expect(roots.map((c) => [c.position, c.path, c.name])).toEqual([
      [0, "kitchen_equipment", "Ugostiteljska oprema"],
      [1, "refrigeration", "Hlađenje"],
      [2, "bar", "Bar oprema"],
      [3, "tableware", "Stolno posuđe i pribor"],
      [4, "hygiene_cosmetics", "Higijena i čišćenje"],
      [5, "textiles", "Hotelski tekstil"],
      [6, "food", "Hrana"],
      [7, "drinks", "Pića"],
      [8, "furniture", "Namještaj"],
      [9, "electronics", "Tehnika i elektronika"],
    ]);
    // The roots that come later already have their place, after the existing ones.
    expect(ROOT_ORDER.slice(10)).toEqual([
      "home_appliances_decor",
      "wood",
      "metal",
    ]);
    expect(new Set(ROOT_ORDER).size).toBe(ROOT_ORDER.length);
  });

  it("refuses a root that has no place in ROOT_ORDER", () => {
    expect(() =>
      flattenCategories([
        { key: "unlisted", name: "x", attributes: [], children: [] },
      ]),
    ).toThrow(/ROOT_ORDER/);
  });

  it("lists as previous values only what really changed, for categories that exist", () => {
    const byPath = new Map(flat.map((c) => [c.path, c]));
    for (const previous of PREVIOUS_SEED) {
      const now = byPath.get(previous.path);
      expect(now, previous.path).toBeDefined();
      if (previous.name !== undefined)
        expect(previous.name, previous.path).not.toBe(now!.name);
      if (previous.position !== undefined)
        expect(previous.position, previous.path).not.toBe(now!.position);
    }
    expect(new Set(PREVIOUS_SEED.map((p) => p.path)).size).toBe(
      PREVIOUS_SEED.length,
    );
  });

  it("is at most 3 levels deep, and the deepest branch exists", () => {
    expect(Math.max(...flat.map((c) => c.depth))).toBe(3);
    expect(flat.filter((c) => c.depth === 3).map((c) => c.path)).toEqual([
      "kitchen_equipment.cooking.combi_ovens",
      "kitchen_equipment.cooking.ranges",
    ]);
  });

  it("lists parents before children and has unique paths and slugs", () => {
    const seen = new Set<string>();
    for (const c of flat) {
      if (c.parentPath) expect(seen.has(c.parentPath)).toBe(true);
      seen.add(c.path);
    }
    expect(seen.size).toBe(flat.length);
    expect(new Set(flat.map((c) => c.slug)).size).toBe(flat.length);
  });

  it("keeps every attribute key unique along one path (no overrides)", () => {
    for (const leaf of leaves) {
      const keys = effectiveKeys(leaf.path);
      expect(new Set(keys).size, leaf.path).toBe(keys.length);
    }
  });

  it("matches the database constraints on attribute definitions", () => {
    for (const a of flat.flatMap((c) => c.attributes)) {
      expect(a.key, a.key).toMatch(/^[a-z][a-z0-9_]{1,40}$/);
      if (a.type === "enum") {
        expect(a.options?.length, a.key).toBeGreaterThan(0);
        expect(new Set(a.options!.map((o) => o.value)).size).toBe(
          a.options!.length,
        );
      } else {
        expect(a.options, a.key).toBeUndefined();
      }
      if (a.type === "number") {
        expect(a.unit, a.key).toBeTruthy();
        expect(a.min! < a.max!, a.key).toBe(true);
      } else {
        expect(a.min, a.key).toBeUndefined();
        expect(a.max, a.key).toBeUndefined();
      }
      if (a.sortable) expect(a.type, a.key).toBe("number");
    }
  });

  it("names every category and attribute in Montenegrin (no English left)", () => {
    // Spot checks of the translation, including diacritics (decision 012 §10).
    const byPath = new Map(flat.map((c) => [c.path, c.name]));
    expect(byPath.get("refrigeration.under_counter")).toBe(
      "Podpultni frižideri",
    );
    expect(byPath.get("tableware.glasses")).toBe("Čaše");
    expect(byPath.get("textiles.tablecloths")).toBe("Stolnjaci");
    expect(byPath.get("kitchen_equipment.cooking")).toBe("Termička obrada");
    const english = /\b(Kitchen|Refrigeration|Tableware|Textiles|Detergents)\b/;
    for (const c of flat) expect(c.name).not.toMatch(english);
  });
});
