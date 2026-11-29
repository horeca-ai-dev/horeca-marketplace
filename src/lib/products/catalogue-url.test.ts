import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  SEARCH_DEFAULT_PAGE_SIZE,
  searchProductsSchema,
  type SearchProductsFilters,
} from "@/lib/schemas/search";
import {
  FILTER_VALUES_MAX,
  SORT_OPTIONS,
  catalogueHref,
  changeFilters,
  changePage,
  changeSort,
  clearFilters,
  clearSearch,
  hasFilters,
  headerSearchTarget,
  readCatalogueQuery,
  sortOptionOf,
  toUrlSearchParams,
  withoutIgnoredFilters,
} from "./catalogue-url";

const CATEGORY = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e11";
const OTHER_CATEGORY = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e12";
const DEFAULTS = {
  sort: "relevance",
  page: 1,
  pageSize: SEARCH_DEFAULT_PAGE_SIZE,
} as const;

const read = (query: string) => readCatalogueQuery(query);
const href = (filters: SearchProductsFilters, current = "") =>
  catalogueHref("/buyer", current, filters);
/** The query string a state is written as. */
const written = (filters: SearchProductsFilters) =>
  href(filters).replace(/^\/buyer\??/, "");

describe("readCatalogueQuery", () => {
  it("an empty URL is the default state", () => {
    expect(read("")).toEqual(DEFAULTS);
  });

  it("reads every top-level parameter", () => {
    expect(
      read(
        `q=fri%C5%BEider&categoryId=${CATEGORY}&minPriceCents=1000&maxPriceCents=250000` +
          "&supplierIds=org_a&supplierIds=org_b&sort=price&dir=desc&page=3",
      ),
    ).toEqual({
      q: "frižider",
      categoryId: CATEGORY,
      minPriceCents: 1000,
      maxPriceCents: 250000,
      supplierIds: ["org_a", "org_b"],
      sort: "price",
      dir: "desc",
      page: 3,
      pageSize: SEARCH_DEFAULT_PAGE_SIZE,
    });
  });

  it("reads the three kinds of attribute filter", () => {
    expect(
      read(
        `categoryId=${CATEGORY}&attr.material=inox&attr.material=staklo` +
          "&attr.dishwasher_safe.is=false&attr.capacity_l.min=0.5&attr.capacity_l.max=20&attr.width_cm.min=60",
      ).attributes,
    ).toEqual({
      material: ["inox", "staklo"],
      dishwasher_safe: false,
      capacity_l: { min: 0.5, max: 20 },
      width_cm: { min: 60 },
    });
  });

  it("an enum option called 'true' stays an enum value", () => {
    expect(read(`categoryId=${CATEGORY}&attr.flag=true`).attributes).toEqual({
      flag: ["true"],
    });
  });

  it("trims the query; only spaces is no query", () => {
    expect(read("q=++kafa++").q).toBe("kafa");
    expect(read("q=+++").q).toBeUndefined();
  });

  it("removes repeated suppliers and enum values", () => {
    const filters = read(
      `categoryId=${CATEGORY}&supplierIds=a&supplierIds=a&attr.material=inox&attr.material=inox`,
    );
    expect(filters.supplierIds).toEqual(["a"]);
    expect(filters.attributes).toEqual({ material: ["inox"] });
  });

  it.each([
    ["an unknown sort", "sort=cheapest"],
    ["a direction without a sort", "dir=desc"],
    ["a direction for relevance", "sort=relevance&dir=desc"],
    ["page 0", "page=0"],
    ["a negative page", "page=-2"],
    ["a page that is not a number", "page=abc"],
    ["a page above the limit", "page=1001"],
    ["a decimal page", "page=1.5"],
    ["a category that is not a uuid", "categoryId=frizideri"],
    ["a price that is not whole cents", "minPriceCents=12.5"],
    ["a negative price", "maxPriceCents=-1"],
    ["a price above the ceiling", "maxPriceCents=100000001"],
    ["a query that is too long", `q=${"a".repeat(101)}`],
    ["an empty supplier", "supplierIds="],
    ["attributes without a category", "attr.material=inox"],
    ["a page size", "pageSize=60"],
    ["a parameter of somebody else", "product=low_stock&images=x"],
  ])("drops %s", (_name, query) => {
    expect(read(query)).toEqual(DEFAULTS);
  });

  it("`newest` has no direction", () => {
    expect(read("sort=newest&dir=desc")).toEqual({
      ...DEFAULTS,
      sort: "newest",
    });
  });

  it("ascending is the default and is not kept", () => {
    expect(read("sort=name&dir=asc")).toEqual({ ...DEFAULTS, sort: "name" });
  });

  it("a price range that contradicts itself loses both ends, the rest stays", () => {
    expect(read("q=so&minPriceCents=500&maxPriceCents=100")).toEqual({
      ...DEFAULTS,
      q: "so",
    });
  });

  it("more than 20 suppliers: the supplier filter is dropped", () => {
    const query = Array.from({ length: 21 }, (_, i) => `supplierIds=s${i}`);
    expect(read(query.join("&")).supplierIds).toBeUndefined();
  });

  it.each([
    ["a key with a dot too many", "attr.a.b.c=1"],
    ["a key in the wrong format", "attr.Material=inox"],
    ["an unknown suffix", "attr.material.like=in"],
    ["a boolean that is neither true nor false", "attr.bio.is=yes"],
    ["a range that is not a number", "attr.capacity_l.min=abc"],
    ["a range in exponent form", "attr.capacity_l.min=1e3"],
    ["a range with min above max", "attr.x_cm.min=5&attr.x_cm.max=1"],
    ["one key in two forms", "attr.material=inox&attr.material.is=true"],
  ])("drops an attribute filter with %s, keeps the others", (_name, query) => {
    const filters = read(`categoryId=${CATEGORY}&attr.ok.is=true&${query}`);
    expect(filters.categoryId).toBe(CATEGORY);
    expect(filters.attributes).toEqual({ ok: true });
  });

  it("reads a page's searchParams record (repeated parameters as arrays)", () => {
    const params = toUrlSearchParams({
      q: "so",
      supplierIds: ["a", "b"],
      page: undefined,
    });
    expect(readCatalogueQuery(params)).toEqual({
      ...DEFAULTS,
      q: "so",
      supplierIds: ["a", "b"],
    });
  });
});

describe("FILTER_VALUES_MAX", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  const attribute = (n: number) => ({
    categoryId: CATEGORY,
    attributes: { material: ids(n) },
  });

  it("is the schema's limit for suppliers and for enum values", () => {
    const ok = (input: unknown) =>
      searchProductsSchema.safeParse(input).success;
    expect(ok({ supplierIds: ids(FILTER_VALUES_MAX) })).toBe(true);
    expect(ok({ supplierIds: ids(FILTER_VALUES_MAX + 1) })).toBe(false);
    expect(ok(attribute(FILTER_VALUES_MAX))).toBe(true);
    expect(ok(attribute(FILTER_VALUES_MAX + 1))).toBe(false);
  });
});

describe("catalogueHref", () => {
  it("the default state is the bare path", () => {
    expect(href(read(""))).toBe("/buyer");
    expect(href(read("sort=relevance&page=1&pageSize=24"))).toBe("/buyer");
  });

  it("writes the parameters in a fixed order, defaults left out", () => {
    const filters = read(
      `page=2&sort=price&dir=desc&attr.material=staklo&attr.material=inox&attr.bio.is=true` +
        `&attr.capacity_l.max=20&supplierIds=b&supplierIds=a&maxPriceCents=900&categoryId=${CATEGORY}&q=a+b`,
    );
    expect(href(filters)).toBe(
      `/buyer?q=a+b&categoryId=${CATEGORY}&maxPriceCents=900&supplierIds=b&supplierIds=a` +
        "&attr.bio.is=true&attr.capacity_l.max=20&attr.material=staklo&attr.material=inox" +
        "&sort=price&dir=desc&page=2",
    );
  });

  it("keeps parameters the catalogue does not own and replaces its own", () => {
    expect(
      href(read("q=novo"), "product=low_stock&q=staro&page=4&attr.x.is=true"),
    ).toBe("/buyer?product=low_stock&q=novo");
  });

  it("encodes what a URL cannot carry as it is", () => {
    const filters = changeFilters(read(""), { q: "šećer & so = 100%" });
    expect(read(written(filters)).q).toBe("šećer & so = 100%");
  });
});

describe("changes", () => {
  const start = read(
    `q=so&categoryId=${CATEGORY}&minPriceCents=100&supplierIds=a&attr.bio.is=true&sort=price&dir=desc&page=5`,
  );

  it("a filter change goes back to page 1 and keeps the rest", () => {
    const next = changeFilters(start, { maxPriceCents: 900 });
    expect(next).toEqual({ ...start, maxPriceCents: 900, page: 1 });
  });

  it("a new query goes back to page 1; an empty one removes it", () => {
    expect(changeFilters(start, { q: "ulje" })).toMatchObject({
      q: "ulje",
      page: 1,
      categoryId: CATEGORY,
    });
    expect(written(changeFilters(start, { q: undefined }))).not.toContain("q=");
  });

  it("another category drops the attribute filters", () => {
    const next = changeFilters(start, { categoryId: OTHER_CATEGORY });
    expect(next.categoryId).toBe(OTHER_CATEGORY);
    expect(next.attributes).toBeUndefined();
    expect(next.supplierIds).toEqual(["a"]);
  });

  it("removing the category drops the attribute filters", () => {
    const next = changeFilters(start, { categoryId: undefined });
    expect(next.categoryId).toBeUndefined();
    expect(next.attributes).toBeUndefined();
    expect(searchProductsSchema.safeParse(next).success).toBe(true);
  });

  it("the same category keeps them", () => {
    expect(changeFilters(start, { categoryId: CATEGORY }).attributes).toEqual({
      bio: true,
    });
  });

  it("removing the last supplier removes the filter", () => {
    expect(
      changeFilters(start, { supplierIds: [] }).supplierIds,
    ).toBeUndefined();
  });

  it("clearFilters keeps the query and the sort", () => {
    expect(clearFilters(start)).toEqual({
      ...DEFAULTS,
      q: "so",
      sort: "price",
      dir: "desc",
    });
  });

  it("clearSearch also removes the query", () => {
    expect(clearSearch(start)).toEqual({
      ...DEFAULTS,
      sort: "price",
      dir: "desc",
    });
  });

  it("hasFilters: the query and the sort are not filters", () => {
    expect(hasFilters(read("q=so&sort=name&page=2"))).toBe(false);
    expect(hasFilters(read(`categoryId=${CATEGORY}`))).toBe(true);
    expect(hasFilters(read("minPriceCents=0"))).toBe(true);
    expect(hasFilters(read("supplierIds=a"))).toBe(true);
    expect(hasFilters(start)).toBe(true);
  });

  it("changePage keeps everything else", () => {
    expect(changePage(start, 2)).toEqual({ ...start, page: 2 });
    expect(changePage(start, 0).page).toBe(1);
  });
});

describe("headerSearchTarget", () => {
  const onScreen = read(
    `q=so&categoryId=${CATEGORY}&supplierIds=a&attr.bio.is=true&sort=price&dir=desc&page=5`,
  );

  it("on the catalogue: the new query, filters and sort stay, page 1", () => {
    expect(
      headerSearchTarget({
        pathname: "/buyer",
        filters: onScreen,
        text: "ulje",
      }),
    ).toEqual({
      onCatalogue: true,
      filters: { ...onScreen, q: "ulje", page: 1 },
    });
  });

  it("on the catalogue: an empty box removes only the query", () => {
    const target = headerSearchTarget({
      pathname: "/buyer",
      filters: onScreen,
      text: "   ",
    });
    expect(target).toEqual({
      onCatalogue: true,
      filters: changeFilters(onScreen, { q: undefined }),
    });
  });

  it("elsewhere: the catalogue with only the query, whatever the page had", () => {
    expect(
      headerSearchTarget({
        pathname: "/buyer/products/123",
        filters: onScreen,
        text: "  maslinovo ulje ",
      }),
    ).toEqual({ onCatalogue: false, href: "/buyer?q=maslinovo+ulje" });
  });

  it("elsewhere with an empty box: the bare catalogue", () => {
    expect(
      headerSearchTarget({
        pathname: "/buyer/company",
        filters: onScreen,
        text: "",
      }),
    ).toEqual({ onCatalogue: false, href: "/buyer" });
  });

  it("a page under the catalogue's path is not the catalogue", () => {
    expect(
      headerSearchTarget({
        pathname: "/buyer/orders",
        filters: onScreen,
        text: "x",
      }).onCatalogue,
    ).toBe(false);
  });

  it("another catalogue path (the /dev/style sample)", () => {
    expect(
      headerSearchTarget({
        pathname: "/dev/style",
        filters: onScreen,
        text: "x",
        cataloguePath: "/dev/style",
      }).onCatalogue,
    ).toBe(true);
  });
});

describe("withoutIgnoredFilters", () => {
  const start = read(
    `q=so&categoryId=${CATEGORY}&supplierIds=a&supplierIds=b&attr.bio.is=true&attr.material=inox&sort=name&page=3`,
  );
  const NOTHING = { attributes: [], suppliers: [] };

  it("nothing ignored: the same object, so the page does not redirect", () => {
    expect(withoutIgnoredFilters(start, NOTHING)).toBe(start);
    expect(withoutIgnoredFilters(read(""), NOTHING)).toEqual(DEFAULTS);
  });

  it("something ignored that the URL does not have: still the same object", () => {
    expect(
      withoutIgnoredFilters(start, { attributes: ["gone"], suppliers: ["x"] }),
    ).toBe(start);
  });

  it("removes a stale attribute key, keeps the others and the page", () => {
    const next = withoutIgnoredFilters(start, {
      attributes: ["material"],
      suppliers: [],
    });
    expect(next).toEqual({ ...start, attributes: { bio: true } });
    expect(next.page).toBe(3);
  });

  it("removes a supplier that is no longer visible", () => {
    const next = withoutIgnoredFilters(start, {
      attributes: [],
      suppliers: ["a"],
    });
    expect(next.supplierIds).toEqual(["b"]);
    expect(next.attributes).toEqual(start.attributes);
  });

  it("the last attribute and the last supplier: the filters themselves go", () => {
    const next = withoutIgnoredFilters(start, {
      attributes: ["bio", "material"],
      suppliers: ["a", "b"],
    });
    expect(next).toEqual({
      ...DEFAULTS,
      q: "so",
      categoryId: CATEGORY,
      sort: "name",
      page: 3,
    });
    expect(written(next)).toBe(`q=so&categoryId=${CATEGORY}&sort=name&page=3`);
  });

  it("the result is valid and cleaning twice changes nothing more", () => {
    const ignored = { attributes: ["bio"], suppliers: ["b"] };
    const next = withoutIgnoredFilters(start, ignored);
    expect(searchProductsSchema.safeParse(next).success).toBe(true);
    expect(withoutIgnoredFilters(next, ignored)).toBe(next);
    expect(read(written(next))).toEqual(next);
  });
});

describe("sort options", () => {
  it.each(SORT_OPTIONS.map((o) => [o.id]))("%s survives the URL", (id) => {
    const filters = changeSort(read("q=so&page=3"), id);
    expect(filters.page).toBe(1);
    expect(filters.q).toBe("so");
    expect(sortOptionOf(read(written(filters)))).toBe(id);
  });

  it("changing from a directed sort to relevance drops the direction", () => {
    const filters = changeSort(read("sort=price&dir=desc"), "relevance");
    expect(filters).toEqual(DEFAULTS);
    expect(href(filters)).toBe("/buyer");
  });

  it("an unknown option changes nothing", () => {
    const filters = read("sort=name&page=2");
    expect(changeSort(filters, "random")).toBe(filters);
  });
});

// ───────────────────────── properties ─────────────────────────

const NAMES = [
  "q",
  "categoryId",
  "minPriceCents",
  "maxPriceCents",
  "supplierIds",
  "sort",
  "dir",
  "page",
  "pageSize",
  "attr.material",
  "attr.bio.is",
  "attr.capacity_l.min",
  "attr.capacity_l.max",
  "attr.material.is",
  "attr.Bad",
  "product",
];
const VALUES = [
  "",
  " ",
  "so",
  "šećer & so",
  CATEGORY,
  "0",
  "1",
  "2",
  "-0",
  "-3.50",
  "0.10",
  "999",
  "1001",
  "100000001",
  "true",
  "false",
  "asc",
  "desc",
  "price",
  "name",
  "newest",
  "relevance",
  "inox",
  "1e3",
];
const anyQuery = fc
  .array(
    fc.tuple(
      fc.constantFrom(...NAMES),
      fc.oneof(fc.constantFrom(...VALUES), fc.string({ maxLength: 12 })),
    ),
    { maxLength: 14 },
  )
  .map((pairs) => new URLSearchParams(pairs).toString());

describe("properties", () => {
  it("whatever the URL says, the result is valid for searchProductsSchema", () => {
    fc.assert(
      fc.property(anyQuery, (query) => {
        const filters = read(query);
        expect(searchProductsSchema.safeParse(filters).success).toBe(true);
        expect(filters.pageSize).toBe(SEARCH_DEFAULT_PAGE_SIZE);
      }),
    );
  });

  it("URL → filters → URL → filters gives the same filters", () => {
    fc.assert(
      fc.property(anyQuery, (query) => {
        const filters = read(query);
        expect(read(written(filters))).toEqual(filters);
      }),
    );
  });

  it("the written URL is canonical: writing it again changes nothing", () => {
    fc.assert(
      fc.property(anyQuery, (query) => {
        const once = written(read(query));
        expect(written(read(once))).toBe(once);
      }),
    );
  });
});
