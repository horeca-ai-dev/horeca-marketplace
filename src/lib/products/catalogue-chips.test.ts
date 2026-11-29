import { describe, expect, it } from "vitest";
import { searchProductsSchema, type SearchFacets } from "@/lib/schemas/search";
import { activeFilterChips, type FilterChip } from "./catalogue-chips";
import { clearFilters, hasFilters, readCatalogueQuery } from "./catalogue-url";

const CATEGORY = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e11";

const FACETS: SearchFacets = {
  categories: [],
  suppliers: [
    { id: "org_a", name: "Vetro Pro d.o.o.", count: 4 },
    { id: "org_b", name: "Voćar Zeta d.o.o.", count: 0 },
  ],
  priceRange: { minCents: 100, maxCents: 90000 },
  attributes: [
    {
      key: "material",
      label: "Materijal",
      type: "enum",
      unit: null,
      values: [
        { value: "inox", label: "Inox", count: 3 },
        { value: "staklo", label: "Kaljeno staklo", count: 0 },
      ],
    },
    {
      key: "dishwasher_safe",
      label: "Pranje u mašini",
      type: "boolean",
      trueCount: 2,
      falseCount: 1,
    },
    {
      key: "capacity_l",
      label: "Zapremina",
      type: "number",
      unit: "l",
      min: 1,
      max: 700,
    },
  ],
};
const NO_FACETS: SearchFacets = {
  categories: [],
  suppliers: [],
  priceRange: null,
  attributes: [],
};

const ALL =
  `q=so&sort=price&page=3&categoryId=${CATEGORY}&minPriceCents=500&maxPriceCents=2000` +
  "&supplierIds=org_a&supplierIds=org_b" +
  "&attr.material=inox&attr.material=staklo&attr.dishwasher_safe.is=false&attr.capacity_l.min=5";

const chipsOf = (query: string, facets = FACETS, category = "Frižideri") =>
  activeFilterChips(readCatalogueQuery(query), facets, category);
const byId = (chips: FilterChip[], id: string) => {
  const chip = chips.find((c) => c.id === id);
  if (!chip) throw new Error(`no chip ${id}`);
  return chip;
};

describe("activeFilterChips", () => {
  it("no filters, no chips — the query and the sort are not chips", () => {
    expect(chipsOf("q=so&sort=name&page=2")).toEqual([]);
  });

  it("one chip per removable thing, in a fixed order", () => {
    expect(chipsOf(ALL).map((chip) => chip.id)).toEqual([
      "category",
      "price",
      "supplier:org_a",
      "supplier:org_b",
      "attr:capacity_l",
      "attr:dishwasher_safe",
      "attr:material:inox",
      "attr:material:staklo",
    ]);
  });

  it("takes every name from the facets, also for values with count 0", () => {
    const chips = chipsOf(ALL);
    expect(byId(chips, "category")).toMatchObject({ name: "Frižideri" });
    expect(byId(chips, "supplier:org_b")).toMatchObject({
      name: "Voćar Zeta d.o.o.",
    });
    expect(byId(chips, "attr:material:staklo")).toMatchObject({
      label: "Materijal",
      value: "Kaljeno staklo",
    });
    expect(byId(chips, "attr:dishwasher_safe")).toMatchObject({
      label: "Pranje u mašini",
      value: false,
    });
    expect(byId(chips, "attr:capacity_l")).toMatchObject({
      label: "Zapremina",
      unit: "l",
      min: 5,
      max: undefined,
    });
    expect(byId(chips, "price")).toMatchObject({
      minCents: 500,
      maxCents: 2000,
    });
  });

  it("without facets (the stub search) every name is null and nothing throws", () => {
    const chips = chipsOf(ALL, NO_FACETS, null as unknown as string);
    expect(chips).toHaveLength(8);
    expect(byId(chips, "category")).toMatchObject({ name: null });
    expect(byId(chips, "supplier:org_a")).toMatchObject({ name: null });
    expect(byId(chips, "attr:material:inox")).toMatchObject({
      label: null,
      value: null,
    });
    expect(byId(chips, "attr:capacity_l")).toMatchObject({
      label: null,
      unit: null,
    });
  });

  it("removing a chip removes exactly that filter and goes back to page 1", () => {
    const filters = readCatalogueQuery(ALL);
    const chips = activeFilterChips(filters, FACETS, "Frižideri");

    expect(byId(chips, "price").without).toEqual({
      ...filters,
      minPriceCents: undefined,
      maxPriceCents: undefined,
      page: 1,
    });
    expect(byId(chips, "supplier:org_a").without.supplierIds).toEqual([
      "org_b",
    ]);
    expect(byId(chips, "attr:material:inox").without.attributes).toEqual({
      ...filters.attributes,
      material: ["staklo"],
    });
    expect(
      byId(chips, "attr:dishwasher_safe").without.attributes,
    ).not.toHaveProperty("dishwasher_safe");
    expect(
      byId(chips, "attr:capacity_l").without.attributes,
    ).not.toHaveProperty("capacity_l");
    for (const chip of chips) {
      expect(chip.without.page).toBe(1);
      expect(chip.without.q).toBe("so");
      expect(chip.without.sort).toBe("price");
    }
  });

  it("removing the category removes its attribute filters, keeps the rest", () => {
    const { without } = byId(chipsOf(ALL), "category");
    expect(without.categoryId).toBeUndefined();
    expect(without.attributes).toBeUndefined();
    expect(without.supplierIds).toEqual(["org_a", "org_b"]);
    expect(without.minPriceCents).toBe(500);
  });

  it("the last value of an enum filter, the last supplier, the last attribute: the filter itself goes", () => {
    const chips = chipsOf(
      `categoryId=${CATEGORY}&supplierIds=org_a&attr.material=inox`,
    );
    expect(
      byId(chips, "attr:material:inox").without.attributes,
    ).toBeUndefined();
    expect(byId(chips, "supplier:org_a").without.supplierIds).toBeUndefined();
  });

  it("every `without` is a valid filter object", () => {
    for (const chip of chipsOf(ALL)) {
      expect(
        searchProductsSchema.safeParse(chip.without).success,
        chip.id,
      ).toBe(true);
    }
  });

  it("removing the chips one after another ends where 'Poništite sve' ends", () => {
    let filters = readCatalogueQuery(ALL);
    for (let guard = 0; hasFilters(filters); guard += 1) {
      expect(guard).toBeLessThan(20);
      filters = activeFilterChips(filters, FACETS, "Frižideri")[0]!.without;
    }
    expect(filters).toEqual(clearFilters(readCatalogueQuery(ALL)));
  });

  it("there are chips exactly when there are filters", () => {
    for (const query of [
      "",
      "q=so",
      "minPriceCents=0",
      "supplierIds=x",
      `categoryId=${CATEGORY}`,
      ALL,
    ]) {
      const filters = readCatalogueQuery(query);
      expect(activeFilterChips(filters, FACETS, null).length > 0).toBe(
        hasFilters(filters),
      );
    }
  });
});
