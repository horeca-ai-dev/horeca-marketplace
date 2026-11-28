import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { buildErrorsCsv } from "./errors-csv";
import { CsvFileError, type ProductCsvContext } from "./product-csv";
import { csvTranslator } from "./translator";
import { CSV_BOM } from "./write";

const DEFINITIONS: AttributeDefinition[] = [
  {
    key: "capacity_l",
    label: "capacity_l",
    type: "number",
    unit: "l",
    required: true,
    options: null,
    minValue: "50",
    maxValue: "800",
    isActive: true,
  },
];

const ctx: ProductCsvContext = {
  categoryId: "11111111-1111-4111-8111-111111111111",
  definitions: DEFINITIONS,
  vatRatesBps: [2100, 1500, 700, 0],
  t: csvTranslator(),
};

const HEADER = "sku;name;unit;base_price;vat_rate_bps;capacity_l";
const good = (sku: string, over: Partial<Record<string, string>> = {}) =>
  [
    sku,
    over.name ?? "Frižider",
    "piece",
    over.base_price ?? "489,00",
    "2100",
    over.capacity_l ?? "150",
  ].join(";");
const file = (rows: string[]) =>
  Buffer.from([HEADER, ...rows].join("\n"), "utf8");

const read = (csv: string) =>
  parse(csv, {
    bom: true,
    delimiter: ";",
    relax_column_count: true,
  }) as string[][];

describe("buildErrorsCsv", () => {
  it("contains only the rows with errors: row number, all their messages, then the cells as written", async () => {
    const out = await buildErrorsCsv(
      file([
        good("A-1"),
        good("A-2", { base_price: "-12", capacity_l: "veliki" }), // row 3: two problems
        good("A-3"),
        good("A-4", { capacity_l: "9000" }), // row 5
      ]),
      ctx,
      [],
    );
    expect(out.rows).toBe(2);
    const rows = read(out.csv);
    expect(rows[0]).toEqual(["row", "errors", ...HEADER.split(";")]);
    expect(rows[1]).toEqual([
      "3",
      "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale. | capacity_l mora biti broj (l).",
      "A-2",
      "Frižider",
      "piece",
      "'-12", // neutralised: it starts with "-"
      "2100",
      "veliki",
    ]);
    expect(rows[2]!.slice(0, 3)).toEqual([
      "5",
      "capacity_l mora biti između 50 i 800.",
      "A-4",
    ]);
    expect(rows).toHaveLength(3);
  });

  it("starts with a BOM and uses CRLF, like every export", async () => {
    const out = await buildErrorsCsv(
      file([good("A-1", { base_price: "x" })]),
      ctx,
      [],
    );
    expect(out.csv.startsWith(CSV_BOM)).toBe(true);
    expect(out.csv.endsWith("\r\n")).toBe(true);
  });

  it("a cell that would start a formula is neutralised, in the cells of the file AND in nothing else", async () => {
    const out = await buildErrorsCsv(
      file([
        good("A-1", {
          // As a spreadsheet writes it: the cell is quoted and its own quotes are doubled.
          name: '"=HYPERLINK(""http://evil.example"",""x"")"',
          base_price: "x",
        }),
      ]),
      ctx,
      [],
    );
    const [, row] = read(out.csv);
    expect(row![3]).toBe('\'=HYPERLINK("http://evil.example","x")');
    for (const cell of row!) expect(/^[=+\-@\t\r]/.test(cell)).toBe(false);
  });

  it("rows that were valid but not imported appear through the stored report, with their cells, and a message is not repeated", async () => {
    const stored = [
      {
        row: 3,
        column: "sku",
        message:
          "Proizvod sa ovom šifrom je arhiviran. Vratite ga iz arhive, pa ponovo uvezite fajl.",
      },
      {
        row: 4,
        column: "base_price",
        message:
          "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale.",
      },
    ];
    const out = await buildErrorsCsv(
      file([good("A-1"), good("ARCHIVED"), good("A-3", { base_price: "x" })]),
      ctx,
      stored,
    );
    const rows = read(out.csv);
    expect(rows).toHaveLength(3);
    expect(rows[1]!.slice(0, 3)).toEqual(["3", stored[0]!.message, "ARCHIVED"]);
    // row 4 is invalid for the reader too — and its message is there once
    expect(rows[2]![1]).toBe(stored[1]!.message);
  });

  it("a ragged row is exported as it is", async () => {
    const out = await buildErrorsCsv(
      Buffer.from([HEADER, "A-1;Naziv;piece"].join("\n")),
      ctx,
      [],
    );
    const rows = read(out.csv);
    expect(rows[1]).toEqual([
      "2",
      "Red ima 3 polja, a očekuje se 6.",
      "A-1",
      "Naziv",
      "piece",
    ]);
  });

  it("no row with an error: an empty result (the caller answers 409)", async () => {
    expect(
      await buildErrorsCsv(file([good("A-1"), good("A-2")]), ctx, []),
    ).toEqual({ csv: "", rows: 0 });
  });

  it("a file that cannot be read at all is a CsvFileError", async () => {
    await expect(
      buildErrorsCsv(Buffer.alloc(0), ctx, []),
    ).rejects.toBeInstanceOf(CsvFileError);
  });
});
