import { describe, expect, it } from "vitest";
import type {
  InterpretedFilters,
  SearchInterpretationView,
} from "@/lib/schemas/ai-search";
import { searchProductsSchema, type SearchFacets } from "@/lib/schemas/search";
import { activeFilterChips } from "./catalogue-chips";
import {
  applyInterpretation,
  interpretedChipIds,
  nextInterpretationStep,
  qualifiesForInterpretation,
  readInterpretationMarker,
  splitInterpretedChips,
  withInterpretation,
  withoutInterpretation,
} from "./catalogue-interpretation";
import {
  catalogueHref,
  changeFilters,
  readCatalogueQuery,
} from "./catalogue-url";

const REQUEST = "00000000-0000-4000-8000-000000000001";
const OTHER_REQUEST = "00000000-0000-4000-8000-000000000002";
const CATEGORY = "00000000-0000-4000-8000-000000000011";
const OTHER_CATEGORY = "00000000-0000-4000-8000-000000000012";
const SENTENCE = "nerđajuća kolica za posluživanje do 200 €";

const NO_FACETS: SearchFacets = {
  categories: [],
  suppliers: [],
  priceRange: null,
  attributes: [],
};

/** "nerđajuća kolica za posluživanje do 200 €", as the model reads it. */
const INTERPRETED: InterpretedFilters = {
  q: "kolica za posluživanje",
  categoryId: CATEGORY,
  maxPriceCents: 20000,
  supplierIds: ["org_a"],
  attributes: {
    material: ["inox", "staklo"],
    foldable: true,
    capacity_l: { min: 5 },
  },
};

const read = (query: string) => readCatalogueQuery(query);
const chipsOf = (filters: ReturnType<typeof read>) =>
  activeFilterChips(filters, NO_FACETS, null);
const view = (
  status: SearchInterpretationView["status"],
  filters: InterpretedFilters | null = null,
  requestId = REQUEST,
): SearchInterpretationView => ({
  requestId,
  status,
  filters,
  failureCode: status === "failed" ? "TIMEOUT" : null,
});

/** The applied state: the plain search for the sentence with the interpretation on top. */
const applied = () => {
  const next = applyInterpretation(
    read(`q=${encodeURIComponent(SENTENCE)}`),
    INTERPRETED,
  );
  if (!next) throw new Error("not applied");
  return next;
};

describe("qualifiesForInterpretation", () => {
  it.each([
    ["three words", "kolica za posluživanje", true],
    ["a sentence", SENTENCE, true],
    ["two words, one with a digit", "frižider 300l", true],
    ["two words and a number", "čaše 6", true],
    ["two plain words", "inox kolica", false],
    ["one word", "frižider", false],
    ["one word with a digit", "a4", false],
    ["too short", "a", false],
    ["only spaces", "     ", false],
    ["longer than the catalogue's query", "riječ ".repeat(21), false],
    ["spaces around and between", "  kolica   za   posluživanje ", true],
  ])("%s → %s", (_name, text, expected) => {
    expect(qualifiesForInterpretation(text)).toBe(expected);
  });

  it("the query already on screen is not asked again", () => {
    expect(qualifiesForInterpretation(` ${SENTENCE} `, SENTENCE)).toBe(false);
    expect(qualifiesForInterpretation(SENTENCE, "kolica")).toBe(true);
  });
});

describe("the URL marker", () => {
  it("no parameter, no marker", () => {
    expect(readInterpretationMarker("q=so&page=2")).toBeNull();
  });

  it("an id that is not a uuid is no marker", () => {
    expect(readInterpretationMarker("nl=abc")).toBeNull();
    expect(readInterpretationMarker("nlq=kolica")).toBeNull();
  });

  it("asked, not applied", () => {
    expect(readInterpretationMarker(`q=a+b+c&nl=${REQUEST}`)).toEqual({
      requestId: REQUEST,
      appliedFrom: null,
    });
  });

  it("applied: the sentence is kept (trimmed)", () => {
    expect(
      readInterpretationMarker(`nl=${REQUEST}&nlq=+kolica+do+200+%E2%82%AC+`),
    ).toEqual({ requestId: REQUEST, appliedFrom: "kolica do 200 €" });
  });

  it("an empty or too long sentence reads as not applied", () => {
    expect(readInterpretationMarker(`nl=${REQUEST}&nlq=`)?.appliedFrom).toBe(
      null,
    );
    expect(
      readInterpretationMarker(`nl=${REQUEST}&nlq=${"a".repeat(101)}`)
        ?.appliedFrom,
    ).toBe(null);
  });

  it("is written after the catalogue's parameters and read back", () => {
    const written = withInterpretation("/kupac?q=kolica&page=2", {
      requestId: REQUEST,
      appliedFrom: SENTENCE,
    });
    expect(
      written.startsWith(`/kupac?q=kolica&page=2&nl=${REQUEST}&nlq=`),
    ).toBe(true);
    expect(readInterpretationMarker(written.split("?")[1]!)).toEqual({
      requestId: REQUEST,
      appliedFrom: SENTENCE,
    });
  });

  it("a new marker replaces the old one; null removes both", () => {
    const old = `/kupac?q=so&nl=${REQUEST}&nlq=stara`;
    expect(withInterpretation(old, { requestId: OTHER_REQUEST })).toBe(
      `/kupac?q=so&nl=${OTHER_REQUEST}`,
    );
    expect(withInterpretation(old, null)).toBe("/kupac?q=so");
    expect(withInterpretation(`/kupac?nl=${REQUEST}`, null)).toBe("/kupac");
    expect(withInterpretation("/kupac", null)).toBe("/kupac");
  });

  it("survives a filter, sort or page change (the catalogue does not own it)", () => {
    const query = `q=so&nl=${REQUEST}&nlq=so+do+5`;
    const next = changeFilters(read(query), { maxPriceCents: 500 });
    expect(catalogueHref("/kupac", query, next)).toBe(
      `/kupac?nl=${REQUEST}&nlq=so+do+5&q=so&maxPriceCents=500`,
    );
  });
});

describe("applyInterpretation", () => {
  it("replaces the query, sets the filters, keeps the sort, goes to page 1", () => {
    const start = read(
      `q=${encodeURIComponent(SENTENCE)}&sort=price&dir=desc&page=4`,
    );
    const next = applyInterpretation(start, INTERPRETED);
    expect(next).toEqual({
      ...start,
      ...INTERPRETED,
      page: 1,
    });
    expect(searchProductsSchema.safeParse(next).success).toBe(true);
  });

  it("round-trips through the URL", () => {
    const next = applied();
    const url = catalogueHref("/kupac", "", next).split("?")[1]!;
    expect(read(url)).toEqual(next);
  });

  it("an interpretation without a query removes the query", () => {
    const next = applyInterpretation(read("q=kolica+do+200"), {
      categoryId: CATEGORY,
    });
    expect(next?.q).toBeUndefined();
    expect(next?.categoryId).toBe(CATEGORY);
  });

  it("no filter at all: nothing to apply (the query alone is not an interpretation)", () => {
    expect(applyInterpretation(read("q=a+b+c"), {})).toBeNull();
    expect(applyInterpretation(read("q=a+b+c"), { q: "a b" })).toBeNull();
    expect(
      applyInterpretation(read("q=a+b+c"), { q: "a", supplierIds: [] }),
    ).toBeNull();
  });

  it("filters it does not name stay; another category drops the old attributes", () => {
    const start = read(
      `q=x+y+z&categoryId=${OTHER_CATEGORY}&attr.colour=red&supplierIds=org_b&minPriceCents=100`,
    );
    const next = applyInterpretation(start, {
      categoryId: CATEGORY,
      attributes: { foldable: true },
    });
    expect(next).toMatchObject({
      categoryId: CATEGORY,
      attributes: { foldable: true },
      supplierIds: ["org_b"],
      minPriceCents: 100,
    });
    expect(next?.q).toBeUndefined();
  });

  it("a price it names replaces both ends", () => {
    const next = applyInterpretation(
      read("q=x+y+z&minPriceCents=50000&maxPriceCents=90000"),
      { maxPriceCents: 20000 },
    );
    expect(next?.minPriceCents).toBeUndefined();
    expect(next?.maxPriceCents).toBe(20000);
  });

  it("a result the catalogue's schema rejects is not applied", () => {
    // Attribute filters without a category.
    expect(
      applyInterpretation(read("q=x+y+z"), { attributes: { foldable: true } }),
    ).toBeNull();
  });
});

describe("interpreted chips", () => {
  it("every chip of a freshly applied interpretation is interpreted", () => {
    const filters = applied();
    const chips = chipsOf(filters);
    const split = splitInterpretedChips(chips, filters, INTERPRETED);
    expect(split.other).toEqual([]);
    expect(split.interpreted.map((chip) => chip.id)).toEqual([
      "category",
      "price",
      "supplier:org_a",
      "attr:capacity_l",
      "attr:foldable",
      "attr:material:inox",
      "attr:material:staklo",
    ]);
    // The ids are built in two places: they must be the same ones.
    expect(interpretedChipIds(filters, INTERPRETED)).toEqual(
      new Set(chips.map((chip) => chip.id)),
    );
  });

  it("no interpretation: every chip is an ordinary one", () => {
    const filters = applied();
    const chips = chipsOf(filters);
    expect(splitInterpretedChips(chips, filters, null)).toEqual({
      interpreted: [],
      other: chips,
    });
  });

  it.each([
    ["price", `q=kolica+za+poslu%C5%BEivanje&categoryId=${CATEGORY}`],
    ["supplier:org_a", "maxPriceCents=20000"],
    ["attr:foldable", "attr.capacity_l.min=5&attr.material=inox"],
    ["attr:material:inox", "attr.material=staklo"],
    ["attr:capacity_l", "attr.foldable.is=true"],
  ])(
    "removing %s: the URL loses it, the others stay interpreted",
    (id, has) => {
      const filters = applied();
      const chip = chipsOf(filters).find((c) => c.id === id)!;
      const url = catalogueHref(
        "/kupac",
        `nl=${REQUEST}&nlq=x`,
        chip.without,
      ).split("?")[1]!;
      expect(url).toContain(has);
      expect(url).toContain(`nl=${REQUEST}`);

      const after = read(url);
      const split = splitInterpretedChips(chipsOf(after), after, INTERPRETED);
      expect(split.other).toEqual([]);
      expect(split.interpreted.map((c) => c.id)).not.toContain(id);
      expect(split.interpreted).toHaveLength(6);
    },
  );

  it("removing the category removes its attribute chips too", () => {
    const filters = applied();
    const chip = chipsOf(filters).find((c) => c.id === "category")!;
    const split = splitInterpretedChips(
      chipsOf(chip.without),
      chip.without,
      INTERPRETED,
    );
    expect(split.interpreted.map((c) => c.id)).toEqual([
      "price",
      "supplier:org_a",
    ]);
  });

  it("a filter changed by hand leaves the group; one added by hand never joins it", () => {
    const filters = changeFilters(applied(), {
      maxPriceCents: 15000,
      supplierIds: ["org_a", "org_b"],
      attributes: {
        ...INTERPRETED.attributes,
        foldable: false,
        capacity_l: { min: 5, max: 50 },
        colour: ["red"],
      },
    });
    const split = splitInterpretedChips(chipsOf(filters), filters, INTERPRETED);
    expect(split.interpreted.map((c) => c.id)).toEqual([
      "category",
      "supplier:org_a",
      "attr:material:inox",
      "attr:material:staklo",
    ]);
    expect(split.other.map((c) => c.id)).toEqual([
      "price",
      "supplier:org_b",
      "attr:capacity_l",
      "attr:colour:red",
      "attr:foldable",
    ]);
  });

  it("under another category the same attribute key is not the interpreted one", () => {
    const filters = changeFilters(applied(), {
      categoryId: OTHER_CATEGORY,
      attributes: { foldable: true },
    });
    expect([...interpretedChipIds(filters, INTERPRETED)]).toEqual([
      "price",
      "supplier:org_a",
    ]);
  });
});

describe("withoutInterpretation", () => {
  it("the sentence as a plain search: interpreted filters go, the sort stays", () => {
    const filters = { ...applied(), sort: "name" as const };
    expect(withoutInterpretation(filters, INTERPRETED, SENTENCE)).toEqual({
      q: SENTENCE,
      sort: "name",
      page: 1,
      pageSize: filters.pageSize,
    });
  });

  it("filters set or changed by hand stay", () => {
    const filters = changeFilters(applied(), {
      maxPriceCents: 15000,
      supplierIds: ["org_a", "org_b"],
    });
    const plain = withoutInterpretation(filters, INTERPRETED, SENTENCE);
    expect(plain).toMatchObject({
      q: SENTENCE,
      maxPriceCents: 15000,
      supplierIds: ["org_b"],
    });
    expect(plain.categoryId).toBeUndefined();
    expect(plain.attributes).toBeUndefined();
    expect(searchProductsSchema.safeParse(plain).success).toBe(true);
  });
});

describe("nextInterpretationStep", () => {
  const pendingUrl = `q=${encodeURIComponent(SENTENCE)}&nl=${REQUEST}`;
  const step = (query: string, v: SearchInterpretationView | null) =>
    nextInterpretationStep({ query, filters: read(query), view: v });
  const appliedUrl = () =>
    withInterpretation(catalogueHref("/kupac", "", applied()), {
      requestId: REQUEST,
      appliedFrom: SENTENCE,
    }).split("?")[1]!;

  it("a URL without the parameters: nothing to do", () => {
    expect(step("q=so", null)).toEqual({ kind: "none" });
  });

  it("pending: the plain search, keep polling", () => {
    expect(step(pendingUrl, view("pending"))).toEqual({ kind: "pending" });
  });

  it("ready: apply on top of the URL's state, with the sentence", () => {
    expect(step(pendingUrl, view("ready", INTERPRETED))).toEqual({
      kind: "apply",
      filters: applied(),
      sentence: SENTENCE,
    });
  });

  it("applied: show, with the sentence from the URL (reload, back, a shared link)", () => {
    expect(step(appliedUrl(), view("ready", INTERPRETED))).toEqual({
      kind: "show",
      interpreted: INTERPRETED,
      sentence: SENTENCE,
    });
  });

  it.each([
    ["failed", view("failed")],
    ["not readable (another organization, AI off, an error)", null],
    ["ready without a filter", view("ready", { q: "kolica" })],
    ["ready without filters at all", view("ready", null)],
    [
      "the answer of another request",
      view("ready", INTERPRETED, OTHER_REQUEST),
    ],
  ])("%s → the plain search", (_name, v) => {
    expect(step(pendingUrl, v)).toEqual({ kind: "strip" });
  });

  it.each([
    ["an id that is not a uuid", "q=a+b+c&nl=abc"],
    ["a sentence without an id", "q=a&nlq=a+b+c"],
  ])("%s → the parameters go", (_name, query) => {
    expect(step(query, view("ready", INTERPRETED))).toEqual({ kind: "strip" });
  });

  it("ready, but the buyer removed the query while waiting → not applied", () => {
    expect(step(`nl=${REQUEST}`, view("ready", INTERPRETED))).toEqual({
      kind: "strip",
    });
  });

  it("applied, and the interpretation is not readable any more → ordinary filters", () => {
    expect(step(appliedUrl(), null)).toEqual({ kind: "strip" });
    expect(step(appliedUrl(), view("failed"))).toEqual({ kind: "strip" });
  });

  it("applied, every interpreted chip removed → the parameters go", () => {
    const query = `q=kolica&supplierIds=org_b&nl=${REQUEST}&nlq=a+b+c`;
    expect(step(query, view("ready", INTERPRETED))).toEqual({ kind: "strip" });
  });
});
