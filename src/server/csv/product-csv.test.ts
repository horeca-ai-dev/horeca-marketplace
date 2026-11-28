import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_CSV_ROWS, MAX_REPORT_ISSUES } from "@/lib/schemas/csv-import";
import type { AttributeDefinition } from "@/server/domain/attributes";
import {
  CsvFileError,
  readProductCsv,
  validateProductCsv,
  type ProductCsvContext,
  type RowResult,
} from "./product-csv";
import { csvTranslator } from "./translator";

// ───────────────────────── fixtures: an "under counter fridge" category ─────────────────────────

const CATEGORY_ID = "11111111-1111-4111-8111-111111111111";

const def = (
  over: Partial<AttributeDefinition> &
    Pick<AttributeDefinition, "key" | "type">,
): AttributeDefinition => ({
  label: over.key,
  unit: null,
  required: false,
  options: null,
  minValue: null,
  maxValue: null,
  isActive: true,
  ...over,
});

const DEFINITIONS: AttributeDefinition[] = [
  def({
    key: "capacity_l",
    type: "number",
    unit: "l",
    required: true,
    minValue: "50",
    maxValue: "800",
  }),
  def({
    key: "doors",
    type: "number",
    required: true,
    minValue: "1",
    maxValue: "4",
  }),
  def({
    key: "door_type",
    type: "enum",
    options: [
      { value: "solid", label: "Puna" },
      { value: "glass", label: "Staklena" },
    ],
  }),
  def({
    key: "energy_class",
    type: "enum",
    options: ["a", "b", "c", "d", "e", "f", "g"].map((v) => ({
      value: v,
      label: v.toUpperCase(),
    })),
  }),
  def({ key: "temp_min_c", type: "number", unit: "°C", minValue: "-5" }),
  def({ key: "has_lock", type: "boolean" }),
  def({ key: "note", type: "text" }),
  def({ key: "old_attr", type: "text", isActive: false }),
];

const ctx: ProductCsvContext = {
  categoryId: CATEGORY_ID,
  definitions: DEFINITIONS,
  vatRatesBps: [2100, 1500, 700, 0],
  t: csvTranslator(),
};

const COLUMNS = [
  "sku",
  "name",
  "description",
  "brand",
  "gtin",
  "mpn",
  "unit",
  "min_order_qty",
  "order_step",
  "base_price",
  "vat_rate_bps",
  "status",
  "capacity_l",
  "doors",
  "door_type",
  "energy_class",
  "temp_min_c",
  "has_lock",
  "note",
];

type Cells = Partial<Record<string, string>>;
const GOOD: Cells = {
  name: "Podpultni frižider",
  unit: "piece",
  base_price: "489,00",
  vat_rate_bps: "2100",
  capacity_l: "150",
  doors: "1",
  door_type: "solid",
  energy_class: "a",
};

/** One row of a file with the template's columns; `over` overrides cells (undefined = leave empty). */
const row = (sku: string, over: Cells = {}, sep = ";"): string =>
  COLUMNS.map((c) => ({ ...GOOD, sku, ...over })[c] ?? "").join(sep);

const file = (rows: string[], sep = ";", columns = COLUMNS) =>
  Buffer.from([columns.join(sep), ...rows].join("\n"), "utf8");

async function collect(buffer: Buffer, context = ctx): Promise<RowResult[]> {
  const results: RowResult[] = [];
  for await (const result of readProductCsv(buffer, context)) {
    results.push(result);
  }
  return results;
}

async function fileError(buffer: Buffer): Promise<string> {
  try {
    await collect(buffer);
  } catch (error) {
    expect(error).toBeInstanceOf(CsvFileError);
    return (error as CsvFileError).message;
  }
  throw new Error("expected a file error");
}

const issuesOf = (results: RowResult[]) =>
  results.flatMap((r) => (r.ok ? [] : r.issues));

// ───────────────────────── good rows ─────────────────────────

describe("readProductCsv: a good file", () => {
  it("turns cells into typed values: cents, numbers, booleans, null for empty optional text", async () => {
    const [result] = await collect(
      file([
        row("UC-1", {
          description: "Tihi rad",
          brand: "Frigo",
          gtin: "12345670",
          base_price: "489,5",
          min_order_qty: "4",
          order_step: "2",
          has_lock: "yes",
          temp_min_c: "-2,5",
          note: "  napomena ",
        }),
      ]),
    );
    expect(result).toMatchObject({ row: 2, ok: true });
    if (!result?.ok) throw new Error("unreachable");
    expect(result.value.status).toBeNull(); // the cell was empty: the import decides (draft for a new product)
    expect(result.value.product).toEqual({
      sku: "UC-1",
      categoryId: CATEGORY_ID,
      name: "Podpultni frižider",
      description: "Tihi rad",
      brand: "Frigo",
      gtin: "12345670",
      mpn: null,
      unit: "piece",
      minOrderQty: 4,
      orderStep: 2,
      basePriceCents: 48_950,
      vatRateBps: 2100,
      attributes: {
        capacity_l: 150,
        doors: 1,
        door_type: "solid",
        energy_class: "a",
        temp_min_c: -2.5,
        has_lock: true,
        note: "napomena",
      },
    });
  });

  it("empty optional cells: description / brand / GTIN become null, quantities default to 1, status to null (not given)", async () => {
    const [result] = await collect(file([row("UC-1")]));
    if (!result?.ok) throw new Error("expected a good row");
    expect(result.value.product).toMatchObject({
      description: null,
      brand: null,
      gtin: null,
      minOrderQty: 1,
      orderStep: 1,
    });
    expect(result.value.status).toBeNull();
  });

  it("an explicit status is read, case-insensitively: `draft` and `active` are different from not saying anything", async () => {
    const [draft] = await collect(file([row("UC-1", { status: "Draft" })]));
    expect(draft?.ok && draft.value.status).toBe("draft");
    const [result] = await collect(file([row("UC-1", { status: "ACTIVE" })]));
    expect(result?.ok && result.value.status).toBe("active");
  });

  it("a header with fewer optional columns works; header names are trimmed and case-insensitive", async () => {
    const columns = [
      " SKU ",
      "Name",
      "unit",
      "base_price",
      "vat_rate_bps",
      "capacity_l",
      "doors",
    ];
    const buffer = Buffer.from(
      [columns.join(";"), "UC-1;Frižider;piece;100;2100;150;1"].join("\n"),
    );
    const [result] = await collect(buffer);
    expect(result?.ok).toBe(true);
  });

  it("reads a UTF-8 file with a BOM and Windows line endings", async () => {
    const text = "﻿" + [COLUMNS.join(";"), row("UC-1")].join("\r\n") + "\r\n";
    const results = await collect(Buffer.from(text, "utf8"));
    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
  });

  it("keeps č ć š ž đ, and a quoted cell may hold the separator and a line break", async () => {
    const [result] = await collect(
      file([
        row("UC-1", {
          name: '"Čaša; „za vino“"',
          description: '"Dva\nreda, evo"',
        }),
      ]),
    );
    if (!result?.ok) throw new Error("expected a good row");
    expect(result.value.product.name).toBe("Čaša; „za vino“");
    expect(result.value.product.description).toBe("Dva\nreda, evo");
  });

  it("row numbers count like a spreadsheet: the header is 1, blank lines count, empty-cell rows are skipped", async () => {
    const buffer = Buffer.from(
      [
        COLUMNS.join(";"),
        "", // row 2: blank line
        row("UC-1"), // row 3
        ";".repeat(COLUMNS.length - 1), // row 4: Excel's empty row
        row("UC-2", { base_price: "x" }), // row 5
      ].join("\n"),
    );
    const results = await collect(buffer);
    expect(results.map((r) => r.row)).toEqual([3, 5]);
  });
});

// ───────────────────────── decimal separators ─────────────────────────

describe("readProductCsv: decimal separators", () => {
  it("a `;` file accepts a comma or a dot, in the price and in number attributes", async () => {
    const results = await collect(
      file([
        row("A", { base_price: "12,34", capacity_l: "150,5" }),
        row("B", { base_price: "12.34", capacity_l: "150.5" }),
      ]),
    );
    for (const r of results) {
      if (!r.ok) throw new Error("expected good rows");
      expect(r.value.product.basePriceCents).toBe(1234);
      expect(r.value.product.attributes.capacity_l).toBe(150.5);
    }
  });

  it("a `,` file accepts the dot ...", async () => {
    const results = await collect(
      file([row("A", { base_price: "12.34", capacity_l: "150.5" }, ",")], ","),
    );
    expect(results[0]?.ok).toBe(true);
  });

  it("... but a comma inside a quoted cell is refused, with a message that says why", async () => {
    const results = await collect(
      file(
        [row("A", { base_price: '"12,34"', capacity_l: '"150,5"' }, ",")],
        ",",
      ),
    );
    const issues = issuesOf(results);
    expect(issues.map((i) => i.column).sort()).toEqual([
      "base_price",
      "capacity_l",
    ]);
    for (const issue of issues) {
      expect(issue.message).toContain(
        "Decimalni zarez je dozvoljen samo u fajlovima sa razdvajačem „;“",
      );
    }
  });

  it("detects the separator from the header: `,` file gives the same rows as the `;` file", async () => {
    // A dot as the decimal mark, so the very same cells are valid in both files.
    const price = { base_price: "489.00" };
    const semicolon = await collect(
      file([row("A", price), row("B", { ...price, name: "Drugi" })]),
    );
    const comma = await collect(
      file(
        [row("A", price, ","), row("B", { ...price, name: "Drugi" }, ",")],
        ",",
      ),
    );
    expect(comma).toEqual(semicolon);
  });
});

// ───────────────────────── the eight deliberate errors of decision 10.10 ─────────────────────────

describe("the demo file with deliberate errors (seed-categories.md): 20 rows, 8 invalid, one report line each", () => {
  const rows = Array.from({ length: 20 }, (_, i) =>
    row(`UC-${i + 2}`, { name: `Frižider ${i + 2}` }),
  );
  // The sheet row of rows[i] is i + 2.
  rows[1] = row("UC-3", { base_price: "-12" }); // row 3
  rows[3] = row("UC-5", { capacity_l: "veliki" }); // row 5
  rows[5] = row("UC-7", { capacity_l: "9000" }); // row 7
  rows[7] = row("UC-9", { door_type: "wood" }); // row 9
  rows[9] = row("UC-11", { doors: "" }); // row 11
  rows[11] = row("UC-2"); // row 13: the SKU of row 2
  rows[13] = row("UC-15", { energy_class: "a+++" }); // row 15
  rows[15] = row("UC-17", { min_order_qty: "6", order_step: "4" }); // row 17

  it("reports exactly those rows, with the right column and a Montenegrin message", async () => {
    const summary = await validateProductCsv(file(rows), ctx);
    expect(summary).toMatchObject({
      totalRows: 20,
      validRows: 12,
      invalidRows: 8,
      issuesTruncated: false,
    });
    expect(summary.issues).toEqual([
      {
        row: 3,
        column: "base_price",
        message:
          "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale.",
      },
      {
        row: 5,
        column: "capacity_l",
        message: "capacity_l mora biti broj (l).",
      },
      {
        row: 7,
        column: "capacity_l",
        message: "capacity_l mora biti između 50 i 800.",
      },
      {
        row: 9,
        column: "door_type",
        message: "door_type mora biti jedna od vrijednosti: solid, glass.",
      },
      { row: 11, column: "doors", message: "doors je obavezno polje." },
      {
        row: 13,
        column: "sku",
        message: "Šifra (SKU) se ponavlja u fajlu (red 2).",
      },
      {
        row: 15,
        column: "energy_class",
        message:
          "energy_class mora biti jedna od vrijednosti: a, b, c, d, e, f, g.",
      },
      {
        row: 17,
        column: "min_order_qty",
        message: "Minimalna količina mora biti višekratnik koraka narudžbe.",
      },
    ]);
  });
});

// ───────────────────────── other row problems ─────────────────────────

describe("readProductCsv: row problems", () => {
  const one = async (cells: Cells) =>
    issuesOf(await collect(file([row("UC-1", cells)])));

  it("reports every problem of a row, and counts the row once", async () => {
    const summary = await validateProductCsv(
      file([
        row("UC-1", { base_price: "x", unit: "tona", vat_rate_bps: "1900" }),
      ]),
      ctx,
    );
    expect(summary.invalidRows).toBe(1);
    expect(summary.issues.map((i) => i.column).sort()).toEqual([
      "base_price",
      "unit",
      "vat_rate_bps",
    ]);
  });

  it("a row with the wrong number of cells is one issue for the whole row", async () => {
    const buffer = Buffer.from(
      [COLUMNS.join(";"), "UC-1;Naziv;piece"].join("\n"),
    );
    const issues = issuesOf(await collect(buffer));
    expect(issues).toEqual([
      {
        row: 2,
        column: "",
        message: `Red ima 3 polja, a očekuje se ${COLUMNS.length}.`,
      },
    ]);
  });

  it.each([
    ["an empty SKU", { sku: "" }, "sku", "sku je obavezno polje."],
    [
      "a SKU with a space",
      { sku: "UC 1" },
      "sku",
      "Šifra (SKU): 1–64 znaka, samo slova, cifre i . _ - /",
    ],
    ["an empty name", { name: "" }, "name", "name je obavezno polje."],
    [
      "a name over 200 characters",
      { name: "x".repeat(201) },
      "name",
      "name: najviše 200 znakova.",
    ],
    [
      "a bad GTIN",
      { gtin: "123" },
      "gtin",
      "GTIN mora imati 8, 12, 13 ili 14 cifara.",
    ],
    [
      "a unit that does not exist",
      { unit: "tona" },
      "unit",
      "Jedinica mora biti jedna od vrijednosti: piece, box, pack, kg, l, m.",
    ],
    [
      "a zero price",
      { base_price: "0" },
      "base_price",
      "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale.",
    ],
    [
      "a price with 3 decimals",
      { base_price: "1,999" },
      "base_price",
      "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale.",
    ],
    [
      "a price with a thousands separator",
      { base_price: "1.234,56" },
      "base_price",
      "Cijena mora biti pozitivan iznos u eurima, sa najviše 2 decimale.",
    ],
    [
      "a VAT rate that is not allowed",
      { vat_rate_bps: "1900" },
      "vat_rate_bps",
      "PDV stopa mora biti jedna od vrijednosti: 2100, 1500, 700, 0 (bazni poeni).",
    ],
    [
      "a quantity of zero",
      { min_order_qty: "0" },
      "min_order_qty",
      "min_order_qty mora biti cijeli broj između 1 i 100000.",
    ],
    [
      "a step that is not a number",
      { order_step: "dva" },
      "order_step",
      "order_step mora biti cijeli broj između 1 i 100000.",
    ],
    [
      "a status that is not allowed",
      { status: "archived" },
      "status",
      "Status mora biti „draft“ ili „active“.",
    ],
    [
      "a boolean that is not one",
      { has_lock: "maybe" },
      "has_lock",
      "has_lock mora biti true/false, yes/no ili 1/0.",
    ],
    [
      "a number below its minimum only",
      { temp_min_c: "-9" },
      "temp_min_c",
      "temp_min_c mora biti najmanje -5.",
    ],
    [
      "a number without a unit that is not a number",
      { doors: "dvoja" },
      "doors",
      "doors mora biti broj.",
    ],
    [
      "a text attribute over 200 characters",
      { note: "x".repeat(201) },
      "note",
      "note: najviše 200 znakova.",
    ],
  ] as [string, Cells, string, string][])(
    "%s",
    async (_label, cells, column, message) => {
      expect(await one(cells)).toEqual([{ row: 2, column, message }]);
    },
  );

  it("accepts the boolean words true/false/yes/no/1/0 in any case", async () => {
    const results = await collect(
      file(
        ["true", "FALSE", "Yes", "no", "1", "0"].map((v, i) =>
          row(`B-${i}`, { has_lock: v }),
        ),
      ),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(
      results.map((r) => r.ok && r.value.product.attributes.has_lock),
    ).toEqual([true, false, true, false, true, false]);
  });

  it("a SKU that repeats is reported on the LATER row only, naming the first", async () => {
    const results = await collect(file([row("DUP"), row("OK"), row("DUP")]));
    expect(results.map((r) => r.ok)).toEqual([true, true, false]);
    expect(issuesOf(results)).toEqual([
      {
        row: 4,
        column: "sku",
        message: "Šifra (SKU) se ponavlja u fajlu (red 2).",
      },
    ]);
  });
});

// ───────────────────────── file problems ─────────────────────────

describe("readProductCsv: a file that cannot be used", () => {
  it("empty, or only blank lines", async () => {
    expect(await fileError(Buffer.alloc(0))).toBe("Fajl je prazan.");
    expect(await fileError(Buffer.from("\n\n  \n"))).toBe("Fajl je prazan.");
  });

  it("a header and nothing else", async () => {
    expect(await fileError(file([]))).toBe(
      "Fajl nema nijedan red sa podacima.",
    );
  });

  it("not UTF-8 (a Windows-1250 file from Excel)", async () => {
    const latin = Buffer.from([
      ...Buffer.from("sku;name\nA;"),
      0xe8,
      0x61,
      0xb9,
      0x61,
    ]);
    expect(await fileError(latin)).toContain("UTF-8");
  });

  it.each([
    [
      "an unknown column",
      COLUMNS.concat("colour"),
      "Kolona „colour“ ne postoji u šablonu ove kategorije.",
    ],
    [
      "a column of an inactive attribute",
      COLUMNS.concat("old_attr"),
      "Kolona „old_attr“ ne postoji u šablonu ove kategorije.",
    ],
    [
      "a repeated column",
      COLUMNS.concat("doors"),
      "Kolona „doors“ se ponavlja u zaglavlju.",
    ],
    [
      "a missing fixed column",
      COLUMNS.filter((c) => c !== "base_price"),
      "Nedostaje kolona „base_price“.",
    ],
    [
      "a missing required attribute column",
      COLUMNS.filter((c) => c !== "doors"),
      "Nedostaje kolona „doors“.",
    ],
  ])("%s", async (_label, columns, message) => {
    expect(await fileError(file([], ";", columns))).toBe(message);
  });

  it("a quote that is never closed names the line", async () => {
    const buffer = Buffer.from(
      [COLUMNS.join(";"), `${row("A")};"oops`].join("\n"),
    );
    expect(await fileError(buffer)).toMatch(
      /^Fajl nije ispravan CSV \(problem u redu \d+\)\.$/,
    );
  });

  // 5,000 rows are read twice here; the default 5 s is too tight when every test file of the suite runs at once.
  it(
    "more than 5,000 data rows is refused; exactly 5,000 is fine",
    { timeout: 30_000 },
    async () => {
      const rows = (n: number) =>
        Array.from({ length: n }, (_, i) => row(`S-${i}`));
      const message = await fileError(file(rows(MAX_CSV_ROWS + 1)));
      expect(message).toBe(
        `Fajl ima više od ${MAX_CSV_ROWS} redova sa podacima.`,
      );
      const summary = await validateProductCsv(file(rows(MAX_CSV_ROWS)), ctx);
      expect(summary).toMatchObject({
        totalRows: MAX_CSV_ROWS,
        validRows: MAX_CSV_ROWS,
      });
    },
  );

  it("the file error comes out of the generator, not from validateProductCsv's counts", async () => {
    await expect(validateProductCsv(file([]), ctx)).rejects.toBeInstanceOf(
      CsvFileError,
    );
  });
});

// ───────────────────────── the report ─────────────────────────

describe("validateProductCsv: the report", () => {
  it("keeps at most 1,000 lines, says so, and keeps the counts exact", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) =>
      row(`S-${i}`, { base_price: "x" }),
    );
    const summary = await validateProductCsv(file(rows), ctx);
    expect(summary.totalRows).toBe(1200);
    expect(summary.invalidRows).toBe(1200);
    expect(summary.validRows).toBe(0);
    expect(summary.issues).toHaveLength(MAX_REPORT_ISSUES);
    expect(summary.issuesTruncated).toBe(true);
    // valid + invalid = total: what the csv_imports_counts CHECK needs
    expect(summary.validRows + summary.invalidRows).toBe(summary.totalRows);
  });

  it("reads lazily: stopping after the first row does not need the rest of the file", async () => {
    const generator = readProductCsv(
      file([row("A"), row("B", { base_price: "x" }), row("C")]),
      ctx,
    );
    const first = await generator.next();
    expect(first.value).toMatchObject({ row: 2, ok: true });
    await generator.return(undefined);
  });
});

// ───────────────────────── properties ─────────────────────────

describe("readProductCsv: properties", () => {
  it("any prices in a `;` file come out as exactly the cents that were written", () =>
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 99_999_999 }), {
          minLength: 1,
          maxLength: 20,
        }),
        fc.constantFrom(".", ","),
        async (centsList, separator) => {
          const rows = centsList.map((cents, i) =>
            row(`P-${i}`, {
              base_price: `${Math.floor(cents / 100)}${separator}${String(cents % 100).padStart(2, "0")}`,
            }),
          );
          const results = await collect(file(rows));
          expect(
            results.map((r) => r.ok && r.value.product.basePriceCents),
          ).toEqual(centsList);
        },
      ),
      { numRuns: 50 },
    ));

  it("whatever the file holds, the reader either finishes or throws a CsvFileError — never anything else", () =>
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.string({ maxLength: 40 }), { maxLength: 8 }),
        fc.constantFrom(";", ","),
        fc.boolean(),
        async (lines, sep, withHeader) => {
          const text = [
            withHeader ? COLUMNS.join(sep) : "",
            ...lines.map((l) => l.split("").join(sep)),
          ].join("\n");
          try {
            await collect(Buffer.from(text, "utf8"));
          } catch (error) {
            expect(error).toBeInstanceOf(CsvFileError);
          }
        },
      ),
      { numRuns: 200 },
    ));
});
