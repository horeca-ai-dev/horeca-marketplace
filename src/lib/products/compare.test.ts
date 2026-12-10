import { describe, expect, it } from "vitest";
import {
  COMPARE_MAX,
  buildAttributeRows,
  compareHref,
  normalizeCompareIds,
  parseStoredCompare,
  readCompareParam,
  toggleCompare,
  valuesDiffer,
} from "./compare";

// Low-entropy ids on purpose (the secret scanner reads test files too).
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [A, B, C, D, E] = [id(1), id(2), id(3), id(4), id(5)];

describe("toggleCompare", () => {
  it("adds a product at the end", () => {
    expect(toggleCompare([A], B)).toEqual({
      selected: [A, B],
      change: "added",
    });
  });

  it("removes a product that is selected and keeps the order of the rest", () => {
    expect(toggleCompare([A, B, C], B)).toEqual({
      selected: [A, C],
      change: "removed",
    });
  });

  it(`does not add a product beyond ${COMPARE_MAX}`, () => {
    const full = [A, B, C, D];
    expect(toggleCompare(full, E)).toEqual({ selected: full, change: "full" });
  });

  it("still removes from a full selection", () => {
    expect(toggleCompare([A, B, C, D], D)).toEqual({
      selected: [A, B, C],
      change: "removed",
    });
  });

  it("does not change the list it was given", () => {
    const selected = [A];
    toggleCompare(selected, B);
    expect(selected).toEqual([A]);
  });
});

describe("normalizeCompareIds", () => {
  it("drops what is not a product id, and duplicates", () => {
    expect(normalizeCompareIds([A, "x", 7, null, A, B])).toEqual([A, B]);
  });

  it(`keeps the first ${COMPARE_MAX}`, () => {
    expect(normalizeCompareIds([A, B, C, D, E])).toEqual([A, B, C, D]);
  });

  it("reads an upper-case id as the same product", () => {
    expect(normalizeCompareIds([A.toUpperCase(), A])).toEqual([A]);
  });
});

describe("parseStoredCompare", () => {
  it("reads a stored selection", () => {
    expect(parseStoredCompare(JSON.stringify([A, B]))).toEqual([A, B]);
  });

  it.each([
    ["nothing stored", null],
    ["not JSON", "{"],
    ["not a list", JSON.stringify({ ids: [A] })],
    ["a list of other things", JSON.stringify(["<script>", 1])],
  ])("answers an empty selection for %s", (_name, raw) => {
    expect(parseStoredCompare(raw)).toEqual([]);
  });

  it("cuts an edited list down to the limit", () => {
    expect(parseStoredCompare(JSON.stringify([A, B, C, D, E]))).toHaveLength(
      COMPARE_MAX,
    );
  });
});

describe("the compare page's URL", () => {
  it("writes the ids into one parameter, readable", () => {
    expect(compareHref([A, B])).toBe(`/kupac/poredjenje?p=${A},${B}`);
  });

  it("has no parameter without ids", () => {
    expect(compareHref([])).toBe("/kupac/poredjenje");
  });

  it("reads back what it wrote", () => {
    const url = new URL(compareHref([A, B, C]), "http://localhost");
    expect(readCompareParam(url.searchParams)).toEqual([A, B, C]);
  });

  it("drops junk, duplicates and a fifth id", () => {
    const query = new URLSearchParams({
      p: `${A},junk,${A},${B},${C},${D},${E}`,
    });
    expect(readCompareParam(query)).toEqual([A, B, C, D]);
  });

  it("reads a repeated parameter", () => {
    const query = new URLSearchParams([
      ["p", A],
      ["p", B],
    ]);
    expect(readCompareParam(query)).toEqual([A, B]);
  });

  it("answers no ids without the parameter", () => {
    expect(readCompareParam(new URLSearchParams())).toEqual([]);
  });
});

describe("valuesDiffer", () => {
  it("is false when every cell says the same", () => {
    expect(valuesDiffer(["a", "a", "a"])).toBe(false);
    expect(valuesDiffer([null, null])).toBe(false);
  });

  it("is true for different values, and for a value next to a missing one", () => {
    expect(valuesDiffer([1, 2])).toBe(true);
    expect(valuesDiffer([true, null])).toBe(true);
  });

  it("is false for one product or none", () => {
    expect(valuesDiffer(["a"])).toBe(false);
    expect(valuesDiffer([])).toBe(false);
  });
});

describe("buildAttributeRows", () => {
  const attribute = (
    key: string,
    label: string,
    value: string | number | boolean,
    unit: string | null = null,
  ) => ({ key, label, unit, value, valueLabel: null });

  it("puts products of one category side by side, in the definitions' order", () => {
    const rows = buildAttributeRows([
      {
        attributes: [
          attribute("capacity_l", "Zapremina", 220, "l"),
          attribute("glass_door", "Staklena vrata", true),
        ],
      },
      {
        attributes: [
          attribute("capacity_l", "Zapremina", 350, "l"),
          attribute("glass_door", "Staklena vrata", true),
        ],
      },
    ]);
    expect(rows.map((row) => row.label)).toEqual([
      "Zapremina",
      "Staklena vrata",
    ]);
    expect(rows[0]?.cells.map((cell) => cell?.value)).toEqual([220, 350]);
    expect(rows.map((row) => row.differs)).toEqual([true, false]);
  });

  it("takes the union of the attributes of different categories, with gaps", () => {
    const rows = buildAttributeRows([
      { attributes: [attribute("capacity_l", "Zapremina", 220, "l")] },
      { attributes: [attribute("material", "Materijal", "inox")] },
    ]);
    expect(rows.map((row) => row.label)).toEqual(["Zapremina", "Materijal"]);
    expect(rows[0]?.cells.map((cell) => cell?.value ?? null)).toEqual([
      220,
      null,
    ]);
    expect(rows[1]?.cells.map((cell) => cell?.value ?? null)).toEqual([
      null,
      "inox",
    ]);
    // A value next to a missing one is a difference.
    expect(rows.every((row) => row.differs)).toBe(true);
  });

  it("keeps one key apart when its label or unit is not the same", () => {
    const rows = buildAttributeRows([
      { attributes: [attribute("capacity", "Kapacitet", 5, "l")] },
      { attributes: [attribute("capacity", "Kapacitet", 5, "kg")] },
    ]);
    expect(rows).toHaveLength(2);
    expect(
      rows.map((row) => row.cells.map((cell) => cell?.unit ?? null)),
    ).toEqual([
      ["l", null],
      [null, "kg"],
    ]);
  });

  it("answers no rows for products without attributes", () => {
    expect(
      buildAttributeRows([{ attributes: [] }, { attributes: [] }]),
    ).toEqual([]);
  });

  it("marks nothing as different for a single product", () => {
    const rows = buildAttributeRows([
      { attributes: [attribute("material", "Materijal", "inox")] },
    ]);
    expect(rows.map((row) => row.differs)).toEqual([false]);
  });
});
