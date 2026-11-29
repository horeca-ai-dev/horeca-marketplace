import { describe, expect, it } from "vitest";
import {
  parseAttributeNumberInput,
  parsePriceInput,
  readRangeInput,
} from "./catalogue-range";
import { catalogueHref, readCatalogueQuery } from "./catalogue-url";

describe("parsePriceInput", () => {
  it.each([
    ["0", 0],
    ["12", 1200],
    ["12,5", 1250],
    ["12,50", 1250],
    ["1.234,56", 123456],
    ["0,07", 7],
    ["19,99 €", 1999],
    ["1000000", 100_000_000],
  ])("%s → %i cents", (text, cents) => {
    expect(parsePriceInput(text)).toBe(cents);
  });

  it.each([
    ["a dot as the decimal point", "12.50"],
    ["three decimals", "12,505"],
    ["a minus sign", "-5"],
    ["letters", "abc"],
    ["nothing", ""],
    ["more than the search accepts", "1000000,01"],
  ])("refuses %s", (_name, text) => {
    expect(parsePriceInput(text)).toBeNull();
  });

  it("0,1 + 0,2 style amounts are exact (no float holds the amount)", () => {
    expect(parsePriceInput("0,29")).toBe(29);
    expect(parsePriceInput("1,15")).toBe(115);
    expect(parsePriceInput("4.107,41")).toBe(410741);
  });
});

describe("parseAttributeNumberInput", () => {
  it.each([
    ["12", 12],
    ["0,5", 0.5],
    ["-3,25", -3.25],
    ["1.500", 1500],
  ])("%s → %d", (text, value) => {
    expect(parseAttributeNumberInput(text)).toBe(value);
  });

  it.each([["12.5.1"], ["abc"], [""], ["0,1234567"], ["1234567890123"]])(
    "refuses %s",
    (text) => {
      expect(parseAttributeNumberInput(text)).toBeNull();
    },
  );

  it("what it accepts survives the URL", () => {
    const category = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e11";
    for (const text of ["0,5", "-3,25", "700", "0,000001", "999999999999"]) {
      const min = parseAttributeNumberInput(text)!;
      const filters = readCatalogueQuery(`categoryId=${category}`);
      const href = catalogueHref("/buyer", "", {
        ...filters,
        attributes: { capacity_l: { min } },
      });
      expect(readCatalogueQuery(href.split("?")[1]!).attributes, text).toEqual({
        capacity_l: { min },
      });
    }
  });
});

describe("readRangeInput", () => {
  const read = (min: string, max: string) =>
    readRangeInput(min, max, parsePriceInput);

  it("both ends", () => {
    expect(read("10", "25,50")).toEqual({ ok: true, min: 1000, max: 2550 });
  });

  it("an empty field is an open end; spaces count as empty", () => {
    expect(read("10", "")).toEqual({ ok: true, min: 1000, max: undefined });
    expect(read("  ", "5")).toEqual({ ok: true, min: undefined, max: 500 });
    expect(read("", "")).toEqual({ ok: true, min: undefined, max: undefined });
  });

  it("equal ends are a range", () => {
    expect(read("5", "5,00")).toEqual({ ok: true, min: 500, max: 500 });
  });

  it("says which field is not a value", () => {
    expect(read("abc", "5")).toEqual({ ok: false, error: "min" });
    expect(read("5", "12.5")).toEqual({ ok: false, error: "max" });
    expect(read("x", "y")).toEqual({ ok: false, error: "min" });
  });

  it("from above to is an error, not a swap", () => {
    expect(read("10", "9,99")).toEqual({ ok: false, error: "order" });
  });
});
