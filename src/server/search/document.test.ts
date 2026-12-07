import { describe, expect, it } from "vitest";
import {
  DESCRIPTION_MAX_CHARS,
  foldDj,
  productIndexSettings,
  toProductDocument,
  type IndexedDefinition,
  type ProductSource,
} from "./document";

const source = (over: Partial<ProductSource> = {}): ProductSource => ({
  id: "p1",
  supplierOrgId: "org-a",
  supplierName: "Gastro Oprema d.o.o.",
  categoryId: "leaf",
  categoryPath: [
    { id: "root", name: "Rashladna oprema" },
    { id: "leaf", name: "Frižideri" },
  ],
  name: "Podpultni frižider",
  brand: "Komovi",
  sku: "RF-150",
  gtin: "12345678",
  mpn: null,
  description: "Opis",
  basePriceCents: 48900,
  unit: "piece",
  createdAt: new Date("2026-11-29T10:00:00.500Z"),
  attributes: {},
  stock: "unknown",
  ...over,
});

const def = (
  key: string,
  over: Partial<IndexedDefinition> = {},
): IndexedDefinition => ({
  key,
  filterable: false,
  sortable: false,
  isActive: true,
  ...over,
});

describe("toProductDocument", () => {
  it("maps the product to the index fields", () => {
    expect(toProductDocument(source(), [])).toEqual({
      id: "p1",
      supplier_org_id: "org-a",
      supplier_name: "Gastro Oprema d.o.o.",
      category_id: "leaf",
      category_ancestor_ids: ["root", "leaf"],
      category_names: ["Rashladna oprema", "Frižideri"],
      name: "Podpultni frižider",
      brand: "Komovi",
      sku: "RF-150",
      gtin: "12345678",
      mpn: null,
      description: "Opis",
      price_cents: 48900,
      unit: "piece",
      created_at: 1795946400, // 2026-11-29T10:00:00Z, the .5 s cut off
      stock: "unknown",
    });
  });

  it("indexes only the attributes of active definitions that are filterable or sortable", () => {
    const document = toProductDocument(
      source({
        attributes: {
          capacity_l: 150,
          finish: "matte",
          no_frost: false,
          note: "free text",
          old: 7,
          stray: "no definition",
        },
      }),
      [
        def("capacity_l", { filterable: true, sortable: true }),
        def("finish", { filterable: true }),
        def("no_frost", { filterable: true }),
        def("note"), // neither filterable nor sortable
        def("old", { filterable: true, isActive: false }),
        def("missing_value", { filterable: true }),
      ],
    );
    const attributes = Object.fromEntries(
      Object.entries(document).filter(([k]) => k.startsWith("attr_")),
    );
    expect(attributes).toEqual({
      attr_capacity_l: 150,
      attr_finish: "matte",
      attr_no_frost: false,
    });
  });

  it("cuts a long description", () => {
    const long = "a".repeat(DESCRIPTION_MAX_CHARS + 50);
    expect(
      toProductDocument(source({ description: long }), []).description,
    ).toHaveLength(DESCRIPTION_MAX_CHARS);
    expect(
      toProductDocument(source({ description: null }), []).description,
    ).toBeNull();
  });

  it("adds the đ → dj copy only when the text has an đ", () => {
    expect(toProductDocument(source(), []).search_dj).toBeUndefined();
    const document = toProductDocument(
      source({
        name: "Aparat za hlađenje",
        brand: null,
        categoryPath: [{ id: "leaf", name: "Đak oprema" }],
        description: null,
      }),
      [],
    );
    expect(document.search_dj).toBe("Aparat za hladjenje Djak oprema");
  });
});

describe("foldDj", () => {
  it("replaces đ and Đ, and nothing else", () => {
    expect(foldDj("Đak, hlađenje, čaša, žica")).toBe(
      "Djak, hladjenje, čaša, žica",
    );
  });
});

describe("productIndexSettings", () => {
  it("adds the filterable and sortable attributes of active definitions, once each, sorted", () => {
    const settings = productIndexSettings([
      def("capacity_l", { filterable: true, sortable: true }),
      def("capacity_l", { filterable: true }), // same key in another subtree
      def("finish", { filterable: true }),
      def("width_mm", { sortable: true }),
      def("note"),
      def("old", { filterable: true, sortable: true, isActive: false }),
    ]);
    expect(settings.filterableAttributes).toEqual([
      "category_ancestor_ids",
      "supplier_org_id",
      "price_cents",
      "sku",
      "attr_capacity_l",
      "attr_finish",
    ]);
    expect(settings.sortableAttributes).toEqual([
      "price_cents",
      "name",
      "created_at",
      "attr_capacity_l",
      "attr_width_mm",
    ]);
  });

  it("turns typo tolerance off for SKU and GTIN, shows only ids, and searches the đ → dj copy", () => {
    const settings = productIndexSettings([]);
    expect(settings.typoTolerance).toEqual({
      disableOnAttributes: ["sku", "gtin"],
    });
    expect(settings.displayedAttributes).toEqual(["id"]);
    expect(settings.searchableAttributes).toContain("search_dj");
    expect(settings.filterableAttributes).not.toContain("stock"); // no stock filter in the MVP
  });

  it("ranks by the sort right after the words (MR-D2), the other rules in Meilisearch's order", () => {
    expect(productIndexSettings([]).rankingRules).toEqual([
      "words",
      "sort",
      "typo",
      "proximity",
      "attribute",
      "exactness",
    ]);
  });
});
