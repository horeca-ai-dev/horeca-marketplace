import { describe, expect, it } from "vitest";
import {
  decimalInputText,
  moneyInputText,
  parseDecimalInput,
  parseMoneyInput,
} from "./number-input";

describe("parseMoneyInput", () => {
  it.each([
    ["489", 48900],
    ["489,5", 48950],
    ["489,50", 48950],
    ["0,01", 1],
    ["1.234,56", 123456],
    ["1.234.567", 123456700],
    ["1234,56", 123456],
    [" 489,00 € ", 48900],
    ["1 234,5", 123450],
  ])("%s → %i cents", (text, cents) => {
    expect(parseMoneyInput(text)).toBe(cents);
  });

  it.each([
    "",
    " ",
    "489.50", // a dot is the thousands separator, never the decimal point
    "1.23",
    "12.3456",
    "489,505", // no third decimal: we never round what the user typed
    "-5",
    "5,",
    ",5",
    "abc",
    "1e3",
    "12,3,4",
  ])("rejects %j", (text) => {
    expect(parseMoneyInput(text)).toBeNull();
  });

  it("keeps every cent of an amount a float would get wrong", () => {
    // 0.1 + 0.2 style traps: the digits are joined as text, never multiplied by 100.
    expect(parseMoneyInput("1,15")).toBe(115);
    expect(parseMoneyInput("4,35")).toBe(435);
    expect(parseMoneyInput("1.000.000,00")).toBe(100_000_000);
  });
});

describe("moneyInputText", () => {
  it.each([
    [48900, "489,00"],
    [5, "0,05"],
    [123456, "1234,56"],
    [BigInt(100), "1,00"],
  ])("%s → %s", (cents, text) => {
    expect(moneyInputText(cents)).toBe(text);
  });

  it("round-trips through the parser", () => {
    for (const cents of [1, 99, 100, 48900, 123456789]) {
      expect(parseMoneyInput(moneyInputText(cents))).toBe(cents);
    }
  });
});

describe("parseDecimalInput", () => {
  it.each([
    ["12", 12],
    ["12,5", 12.5],
    ["-3,25", -3.25],
    ["1.500", 1500],
    ["0,125", 0.125],
    [" 7 ", 7],
  ])("%s → %d", (text, value) => {
    expect(parseDecimalInput(text)).toBe(value);
  });

  it.each(["", "12.5", "1,2,3", "abc", "--1", "1,", "Infinity"])(
    "rejects %j",
    (text) => {
      expect(parseDecimalInput(text)).toBeNull();
    },
  );

  it("round-trips a stored number", () => {
    expect(decimalInputText(12.5)).toBe("12,5");
    expect(parseDecimalInput(decimalInputText(0.75))).toBe(0.75);
  });
});
