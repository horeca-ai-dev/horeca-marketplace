import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";
import { CSV_FIXED_COLUMNS } from "@/lib/schemas/csv-import";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { readProductCsv, type ProductCsvContext } from "./product-csv";
import { templateColumns, templateCsv } from "./template";
import { csvTranslator } from "./translator";
import { CSV_BOM } from "./write";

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

// Ancestor attributes first, then the category's own, as loadAttributeDefinitions orders them.
const DEFINITIONS = [
  def({
    key: "power_w",
    type: "number",
    required: true,
    minValue: "1",
    maxValue: "9999",
  }),
  def({
    key: "capacity_l",
    type: "number",
    required: true,
    minValue: "50",
    maxValue: "800",
  }),
  def({ key: "old_attr", type: "text", isActive: false }),
  def({ key: "note", type: "text" }),
];

const ctx: ProductCsvContext = {
  categoryId: "11111111-1111-4111-8111-111111111111",
  definitions: DEFINITIONS,
  vatRatesBps: [2100, 1500, 700, 0],
  t: csvTranslator(),
};

describe("templateColumns", () => {
  it("is the fixed columns, then the active attribute keys in the order of the definitions", () => {
    expect(templateColumns(DEFINITIONS)).toEqual([
      ...CSV_FIXED_COLUMNS,
      "power_w",
      "capacity_l",
      "note",
    ]);
  });

  it("a category without attributes has only the fixed columns", () => {
    expect(templateColumns([])).toEqual([...CSV_FIXED_COLUMNS]);
  });
});

describe("templateCsv", () => {
  it("is a header row only, with a BOM, `;` and CRLF", () => {
    const csv = templateCsv(templateColumns(DEFINITIONS));
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.slice(1)).toBe(`${templateColumns(DEFINITIONS).join(";")}\r\n`);
  });

  it("the reader accepts it: the template with one filled row is a valid file (the two cannot drift apart)", async () => {
    const columns = templateColumns(DEFINITIONS);
    const [header] = parse(templateCsv(columns), {
      bom: true,
      delimiter: ";",
    }) as string[][];
    expect(header).toEqual(columns);

    const filled: Record<string, string> = {
      sku: "TPL-1",
      name: "Iz šablona",
      unit: "piece",
      base_price: "10,00",
      vat_rate_bps: "2100",
      power_w: "300",
      capacity_l: "150",
    };
    const file = Buffer.from(
      `${columns.join(";")}\n${columns.map((c) => filled[c] ?? "").join(";")}\n`,
      "utf8",
    );
    const results = [];
    for await (const result of readProductCsv(file, ctx)) results.push(result);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: true, row: 2 });
  });

  it("the template is accepted WITH its BOM when it is saved by Excel and uploaded again", async () => {
    const columns = templateColumns(DEFINITIONS);
    const file = Buffer.from(
      templateCsv(columns) +
        columns
          .map(
            (c) =>
              ({
                sku: "B-1",
                name: "x",
                unit: "kg",
                base_price: "1",
                vat_rate_bps: "0",
                power_w: "1",
                capacity_l: "50",
              })[c as never] ?? "",
          )
          .join(";") +
        "\r\n",
      "utf8",
    );
    const results = [];
    for await (const result of readProductCsv(file, ctx)) results.push(result);
    expect(results.map((r) => r.ok)).toEqual([true]);
  });
});
