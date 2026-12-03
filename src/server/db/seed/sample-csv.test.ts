/**
 * The sample import CSVs (D10-A4): the committed files are what the generator produces, and the REAL reader of the
 * import (validateProductCsv) accepts the clean file completely and reports exactly the planned error per bad row.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  validateProductCsv,
  type ProductCsvContext,
} from "@/server/csv/product-csv";
import { csvTranslator } from "@/server/csv/translator";
import { PRODUCT_UNITS, MAX_ORDER_QUANTITY } from "@/lib/schemas/product";
import {
  cleanSampleCsv,
  errorsSampleCsv,
  SAMPLE_CATEGORY,
  SAMPLE_CLEAN_FILE,
  SAMPLE_ERROR_ROWS,
  SAMPLE_ERRORS_FILE,
  SAMPLE_ERRORS_GOOD_ROWS,
  sampleProducts,
  seedDefinitionsOf,
} from "./sample-csv";
import { DEFAULT_SETTINGS } from "./settings";

const CATEGORY_ID = "00000000-0000-4000-8000-000000000001";
const t = csvTranslator();
const vatRatesBps = DEFAULT_SETTINGS.vat_rates_bps as number[];
const context: ProductCsvContext = {
  categoryId: CATEGORY_ID,
  definitions: seedDefinitionsOf(SAMPLE_CATEGORY),
  vatRatesBps,
  t,
};

const committed = (file: string) =>
  readFileSync(
    resolve(import.meta.dirname, "../../../../docs/samples/csv", file),
    "utf8",
  );

/** The report text of each planned error, with the parameters the reader passes. */
const definition = (key: string) =>
  context.definitions.find((d) => d.key === key)!;
const expectedMessage: Record<string, (column: string) => string> = {
  required: (column) => t("row.required", { column }),
  sku: () => t("row.sku"),
  duplicateSku: () => t("row.duplicateSku", { first: 2 }),
  unit: () => t("row.unit", { values: PRODUCT_UNITS.join(", ") }),
  price: () => t("row.price"),
  decimalComma: () => t("row.decimalComma"),
  vat: () => t("row.vat", { values: vatRatesBps.join(", ") }),
  quantity: () => t("row.quantity"),
  integer: (column) =>
    t("row.integer", { column, min: 1, max: MAX_ORDER_QUANTITY }),
  gtin: () => t("row.gtin"),
  status: () => t("row.status"),
  numberBetween: (column) =>
    t("row.numberBetween", {
      column,
      min: Number(definition(column).minValue),
      max: Number(definition(column).maxValue),
    }),
  numberUnit: (column) =>
    t("row.numberUnit", { column, unit: definition(column).unit! }),
  enum: (column) =>
    t("row.enum", {
      column,
      values: definition(column)
        .options!.map((o) => o.value)
        .join(", "),
    }),
  boolean: (column) => t("row.boolean", { column }),
  cellCount: () =>
    t("row.cellCount", {
      found: 5,
      expected: context.definitions.length + 12,
    }),
};

describe("sample import CSVs", () => {
  it("are committed exactly as the generator writes them (run `pnpm samples:csv` after changing the seed)", () => {
    expect(committed(SAMPLE_CLEAN_FILE)).toBe(cleanSampleCsv());
    expect(committed(SAMPLE_ERRORS_FILE)).toBe(errorsSampleCsv());
  });

  it("the clean file: every row is valid", async () => {
    const summary = await validateProductCsv(
      Buffer.from(cleanSampleCsv()),
      context,
    );
    expect(summary.issues).toEqual([]);
    expect(summary.totalRows).toBe(sampleProducts().length);
    expect(summary.validRows).toBe(sampleProducts().length);
    expect(summary.totalRows).toBeGreaterThanOrEqual(5);
  });

  it("the errors file: the good rows pass and each bad row has exactly its planned error", async () => {
    const summary = await validateProductCsv(
      Buffer.from(errorsSampleCsv()),
      context,
    );
    expect(summary.validRows).toBe(SAMPLE_ERRORS_GOOD_ROWS);
    expect(summary.invalidRows).toBe(SAMPLE_ERROR_ROWS.length);
    expect(summary.issues).toEqual(
      SAMPLE_ERROR_ROWS.map((bad, i) => ({
        // Header = row 1, then the good rows.
        row: 2 + SAMPLE_ERRORS_GOOD_ROWS + i,
        column: bad.column,
        message: expectedMessage[bad.message]!(bad.column),
      })),
    );
  });

  it("the errors file shows many DIFFERENT errors", () => {
    const kinds = new Set(SAMPLE_ERROR_ROWS.map((r) => r.message));
    expect(kinds.size).toBe(SAMPLE_ERROR_ROWS.length);
    expect(kinds.size).toBeGreaterThanOrEqual(10);
  });
});
