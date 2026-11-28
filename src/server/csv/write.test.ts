import { parse } from "csv-parse/sync";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CSV_BOM, csvCell, neutraliseFormula, writeCsv } from "./write";

/** What a spreadsheet would run as a formula. */
const DANGEROUS = /^[=+\-@\t\r]/;

const read = (csv: string, delimiter = ";"): string[][] =>
  parse(csv, { bom: true, delimiter, relax_column_count: true });

describe("neutraliseFormula", () => {
  it.each([
    ["=1+1", "'=1+1"],
    ["+49 123", "'+49 123"],
    ["-12", "'-12"],
    ["@SUM(A1:A9)", "'@SUM(A1:A9)"],
    ["\tcmd", "'\tcmd"],
    ["\rcmd", "'\rcmd"],
    [
      '=HYPERLINK("http://evil.example","klik")',
      '\'=HYPERLINK("http://evil.example","klik")',
    ],
  ])("%j starts with a quote afterwards", (cell, expected) => {
    expect(neutraliseFormula(cell)).toBe(expected);
  });

  it.each([
    "Čaša",
    "12",
    "a=b",
    "x-y",
    "mail@example.test",
    "",
    "'=already text",
    " =after a space",
  ])("leaves %j alone", (cell) => {
    expect(neutraliseFormula(cell)).toBe(cell);
  });
});

describe("csvCell", () => {
  it("wraps a cell with the separator, a quote or a line break in quotes and doubles the quotes", () => {
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell('kaže "da"')).toBe('"kaže ""da"""');
    expect(csvCell("dva\nreda")).toBe('"dva\nreda"');
    expect(csvCell("dva\r\nreda")).toBe('"dva\r\nreda"');
  });

  it("only the separator of THIS file needs quotes", () => {
    expect(csvCell("a,b", ";")).toBe("a,b");
    expect(csvCell("a,b", ",")).toBe('"a,b"');
    expect(csvCell("a;b", ",")).toBe("a;b");
  });

  it("neutralises first, then quotes: a dangerous cell with a separator keeps its protective quote inside the quotes", () => {
    expect(csvCell("=a;b")).toBe('"\'=a;b"');
  });
});

describe("writeCsv", () => {
  it("starts with a UTF-8 BOM, ends rows with CRLF and keeps č ć š ž đ", () => {
    const csv = writeCsv([
      ["naziv", "cijena"],
      ["Čaša za vino", "12,50"],
    ]);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv).toBe(`${CSV_BOM}naziv;cijena\r\nČaša za vino;12,50\r\n`);
    expect(Buffer.from(csv, "utf8").subarray(0, 3)).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf]),
    );
  });

  it("our own reader takes it back: separators, quotes and line breaks survive", () => {
    const rows = [
      ["a;b", 'c"d', "e\nf", "g"],
      ["", "Đ", "h,i", "j"],
    ];
    expect(read(writeCsv(rows))).toEqual(rows);
  });

  it("a `,` file works the same way", () => {
    const rows = [
      ["a,b", "c;d"],
      ["e", "f"],
    ];
    expect(read(writeCsv(rows, ","), ",")).toEqual(rows);
  });

  it("property: whatever the cells are, the file reads back with the same cells (a quote in front of the dangerous ones) and no cell can start a formula", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.array(fc.string({ maxLength: 30 }), {
            minLength: 1,
            maxLength: 5,
          }),
          { minLength: 1, maxLength: 6 },
        ),
        (rows) => {
          const back = read(writeCsv(rows));
          expect(back).toEqual(rows.map((row) => row.map(neutraliseFormula)));
          for (const row of back) {
            for (const cell of row) expect(DANGEROUS.test(cell)).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
