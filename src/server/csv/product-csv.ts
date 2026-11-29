/**
 * Reading and validating a product CSV (D6-B2; decision 10.7). Pure: a file and the facts about the category in,
 * rows and report lines out — no database, no storage, no Next.js. The processor loads the facts and calls this;
 * the import phase (D6-B2b) calls the same reader again, because the stored file is re-validated on confirm.
 *
 * `readProductCsv` yields ONE row at a time (csv-parse streams the records), so a 5,000-row file never becomes a
 * list of 5,000 parsed products. Per row it checks every cell and reports EVERY problem of the row, not just the
 * first. What it refuses outright (`CsvFileError`): a file that is not UTF-8, has no rows or more than 5,000, cannot be
 * parsed as CSV, or whose header does not fit the category (unknown, repeated or missing columns).
 *
 * The cell rules mirror `createProductSchema` and the attribute schema, with messages in Montenegrin; the real
 * schemas then run on the result as a safety net, so a rule that is changed there but forgotten here still cannot let
 * a bad row through (it would be reported with the generic "value is not valid" text).
 *
 * Row numbers count like a spreadsheet: the header is row 1.
 */
import { parse } from "csv-parse";
import { Readable } from "node:stream";
import type { z } from "zod";
import {
  CSV_FIXED_COLUMNS,
  CSV_REQUIRED_COLUMNS,
  MAX_CSV_ROWS,
  MAX_REPORT_ISSUES,
  type CsvIssue,
} from "@/lib/schemas/csv-import";
import {
  createProductSchema,
  MAX_ORDER_QUANTITY,
  PRODUCT_UNITS,
  skuSchema,
} from "@/lib/schemas/product";
import {
  attributeValuesSchema,
  type AttributeDefinition,
  type AttributeValues,
} from "@/server/domain/attributes";
import { parseCents } from "@/server/domain/money";
import {
  detectDelimiter,
  normalizeDecimal,
  parseBoolean,
  parseInteger,
  type Delimiter,
} from "./cells";
import type { CsvTranslator } from "./translator";

/** Everything the reader needs to know about the category the file is for. */
export type ProductCsvContext = {
  categoryId: string;
  /** Own and inherited definitions of the category (inactive ones are ignored). */
  definitions: readonly AttributeDefinition[];
  /** `settings.vat_rates_bps`. */
  vatRatesBps: readonly number[];
  t: CsvTranslator;
};

export type ParsedProductRow = {
  row: number;
  /**
   * What the `status` cell says, or `null` when the column is missing or the cell empty. The difference matters to the
   * import: a NEW product with `null` becomes a draft, but an EXISTING one keeps its status — re-importing a file
   * without a status column must not switch live products off.
   */
  status: "draft" | "active" | null;
  product: z.output<typeof createProductSchema>;
};

/** What every row result carries, good or bad: where it came from, as written — the error export needs it. */
type RowOrigin = {
  /** Row number like a spreadsheet: the header is row 1. */
  row: number;
  /** The header cells as written in the file (trimmed), the same array for every row. */
  header: readonly string[];
  /** The cells of this row as written in the file. */
  cells: readonly string[];
};

export type RowResult =
  | (RowOrigin & { ok: true; value: ParsedProductRow })
  | (RowOrigin & { ok: false; issues: CsvIssue[] });

/** The file as a whole cannot be used; the message is meant for the supplier. */
export class CsvFileError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CsvFileError";
  }
}

type Columns = {
  /** Column name → position in the row (empty header cells are skipped). */
  index: ReadonlyMap<string, number>;
  /** The header's width: a row with another number of cells is refused. */
  width: number;
  /** The header cells as written (trimmed, not lower-cased). */
  names: readonly string[];
};

const MAX_RECORD_BYTES = 200_000;
const MAX_QTY = MAX_ORDER_QUANTITY;
const MAX_PRICE_CENTS = 100_000_000;
const GTIN = /^(\d{8}|\d{12,14})$/;

/** The columns of the createProductSchema → the CSV column the supplier knows, for the safety-net messages. */
const SCHEMA_PATH_TO_COLUMN: Record<string, string> = {
  sku: "sku",
  name: "name",
  description: "description",
  brand: "brand",
  gtin: "gtin",
  mpn: "mpn",
  unit: "unit",
  minOrderQty: "min_order_qty",
  orderStep: "order_step",
  basePriceCents: "base_price",
  vatRateBps: "vat_rate_bps",
};

function assertUtf8(file: Buffer, t: CsvTranslator): void {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(file);
  } catch {
    throw new CsvFileError(t("file.notUtf8"));
  }
}

function firstLine(file: Buffer): string {
  const end = file.indexOf(0x0a);
  const line = file
    .subarray(0, end === -1 ? file.length : end)
    .toString("utf8");
  return line.replace(/^﻿/, "");
}

function readHeader(record: string[], ctx: ProductCsvContext): Columns {
  const { t } = ctx;
  const activeDefinitions = ctx.definitions.filter((d) => d.isActive);
  const allowed = new Set<string>([
    ...CSV_FIXED_COLUMNS,
    ...activeDefinitions.map((d) => d.key),
  ]);
  const index = new Map<string, number>();
  record.forEach((cell, position) => {
    const name = cell.trim().toLowerCase();
    if (name === "") return;
    if (index.has(name)) {
      throw new CsvFileError(t("file.duplicateColumn", { column: name }));
    }
    if (!allowed.has(name)) {
      throw new CsvFileError(t("file.unknownColumn", { column: name }));
    }
    index.set(name, position);
  });
  const required = [
    ...CSV_REQUIRED_COLUMNS,
    ...activeDefinitions.filter((d) => d.required).map((d) => d.key),
  ];
  for (const column of required) {
    if (!index.has(column)) {
      throw new CsvFileError(t("file.missingColumn", { column }));
    }
  }
  return {
    index,
    width: record.length,
    names: record.map((cell) => cell.trim()),
  };
}

type RowContext = {
  ctx: ProductCsvContext;
  columns: Columns;
  delimiter: Delimiter;
  /** SKU → the row where it first appeared in this file. */
  seenSkus: Map<string, number>;
  /** The generated attribute schema, built ONCE per file (building it per row costs more than checking the row). */
  attributeSchema: ReturnType<typeof attributeValuesSchema>;
};

function readRow(record: string[], row: number, state: RowContext): RowResult {
  const { ctx, columns, delimiter, seenSkus, attributeSchema } = state;
  const { t } = ctx;
  if (record.length !== columns.width) {
    return {
      row,
      ok: false,
      header: columns.names,
      cells: record,
      issues: [
        {
          row,
          column: "",
          message: t("row.cellCount", {
            found: record.length,
            expected: columns.width,
          }),
        },
      ],
    };
  }

  const issues: CsvIssue[] = [];
  const fail = (column: string, message: string) =>
    issues.push({ row, column, message });
  const cell = (column: string): string => {
    const position = columns.index.get(column);
    return position === undefined ? "" : (record[position] ?? "").trim();
  };
  const required = (column: string): string | null => {
    const value = cell(column);
    if (value === "") {
      fail(column, t("row.required", { column }));
      return null;
    }
    return value;
  };
  const optionalText = (column: string, max: number): string => {
    const value = cell(column);
    if (value.length > max) fail(column, t("row.text", { column, max }));
    return value;
  };
  const quantity = (column: string): number | null => {
    const value = cell(column);
    if (value === "") return 1;
    const parsed = parseInteger(value);
    if (parsed === null || parsed < 1 || parsed > MAX_QTY) {
      fail(column, t("row.integer", { column, min: 1, max: MAX_QTY }));
      return null;
    }
    return parsed;
  };

  // ── the fixed columns
  let sku = required("sku");
  if (sku !== null) {
    if (!skuSchema.safeParse(sku).success) {
      fail("sku", t("row.sku"));
      sku = null;
    } else {
      const first = seenSkus.get(sku);
      if (first !== undefined) {
        fail("sku", t("row.duplicateSku", { first }));
      } else {
        seenSkus.set(sku, row);
      }
    }
  }
  const name = required("name");
  if (name !== null && name.length > 200) {
    fail("name", t("row.text", { column: "name", max: 200 }));
  }
  const description = optionalText("description", 5000);
  const brand = optionalText("brand", 100);
  const mpn = optionalText("mpn", 100);
  const gtin = cell("gtin");
  if (gtin !== "" && !GTIN.test(gtin)) fail("gtin", t("row.gtin"));

  const unit = required("unit");
  if (unit !== null && !PRODUCT_UNITS.includes(unit as never)) {
    fail("unit", t("row.unit", { values: PRODUCT_UNITS.join(", ") }));
  }

  const minOrderQty = quantity("min_order_qty");
  const orderStep = quantity("order_step");
  if (
    minOrderQty !== null &&
    orderStep !== null &&
    minOrderQty % orderStep !== 0
  ) {
    fail("min_order_qty", t("row.quantity"));
  }

  let basePriceCents: number | null = null;
  const priceText = required("base_price");
  if (priceText !== null) {
    const cents =
      delimiter === "," && priceText.includes(",")
        ? "comma"
        : parseCents(priceText);
    if (cents === "comma") {
      fail("base_price", t("row.decimalComma"));
    } else if (cents === null || cents < 1 || cents > MAX_PRICE_CENTS) {
      fail("base_price", t("row.price"));
    } else {
      basePriceCents = cents;
    }
  }

  let vatRateBps: number | null = null;
  const vatText = required("vat_rate_bps");
  if (vatText !== null) {
    const rate = parseInteger(vatText);
    if (rate === null || !ctx.vatRatesBps.includes(rate)) {
      fail(
        "vat_rate_bps",
        t("row.vat", { values: ctx.vatRatesBps.join(", ") }),
      );
    } else {
      vatRateBps = rate;
    }
  }

  let status: "draft" | "active" | null = null;
  const statusText = cell("status").toLowerCase();
  if (statusText === "active" || statusText === "draft") {
    status = statusText;
  } else if (statusText !== "") {
    fail("status", t("row.status"));
  }

  // ── the category's attributes (a required one must have a value: a CSV row is a complete product)
  const attributes: AttributeValues = {};
  for (const def of ctx.definitions) {
    if (!def.isActive || !columns.index.has(def.key)) continue;
    const value = cell(def.key);
    if (value === "") {
      if (def.required) fail(def.key, t("row.required", { column: def.key }));
      continue;
    }
    const parsed = readAttribute(def, value, delimiter, t);
    if (typeof parsed === "object") fail(def.key, parsed.error);
    else attributes[def.key] = parsed;
  }

  const rejected = (): RowResult => ({
    row,
    ok: false,
    issues,
    header: columns.names,
    cells: record,
  });
  if (issues.length > 0) return rejected();

  // ── the safety net: the real schemas
  const candidate = {
    sku,
    categoryId: ctx.categoryId,
    name,
    description,
    brand,
    gtin,
    mpn,
    unit,
    minOrderQty,
    orderStep,
    basePriceCents,
    vatRateBps,
    attributes,
  };
  const product = createProductSchema.safeParse(candidate);
  const attributeCheck = attributeSchema.safeParse(attributes);
  if (!product.success || !attributeCheck.success) {
    const problems = [
      ...(product.success ? [] : product.error.issues),
      ...(attributeCheck.success ? [] : attributeCheck.error.issues),
    ];
    for (const issue of problems) {
      const path = String(issue.path[0] ?? "");
      const column = SCHEMA_PATH_TO_COLUMN[path] ?? path;
      fail(column, t("row.invalid", { column: column || "—" }));
    }
    return rejected();
  }
  return {
    row,
    ok: true,
    header: columns.names,
    cells: record,
    value: { row, status, product: product.data },
  };
}

/** One attribute cell → a typed value, or `{ error }` with the message for the report. */
function readAttribute(
  def: AttributeDefinition,
  value: string,
  delimiter: Delimiter,
  t: CsvTranslator,
): string | number | boolean | { error: string } {
  const column = def.key;
  switch (def.type) {
    case "number": {
      const normalized = normalizeDecimal(value, delimiter);
      if (normalized === "comma") return { error: t("row.decimalComma") };
      if (normalized === null) {
        return {
          error: def.unit
            ? t("row.numberUnit", { column, unit: def.unit })
            : t("row.number", { column }),
        };
      }
      const number = Number(normalized);
      const min = def.minValue === null ? null : Number(def.minValue);
      const max = def.maxValue === null ? null : Number(def.maxValue);
      if ((min !== null && number < min) || (max !== null && number > max)) {
        if (min !== null && max !== null) {
          return { error: t("row.numberBetween", { column, min, max }) };
        }
        return {
          error:
            min !== null
              ? t("row.numberAtLeast", { column, min })
              : t("row.numberAtMost", { column, max: max! }),
        };
      }
      return number;
    }
    case "enum": {
      const values = (def.options ?? []).map((o) => o.value);
      return values.includes(value)
        ? value
        : { error: t("row.enum", { column, values: values.join(", ") }) };
    }
    case "boolean": {
      const flag = parseBoolean(value);
      return flag === null ? { error: t("row.boolean", { column }) } : flag;
    }
    case "text":
      return value.length <= 200
        ? value
        : { error: t("row.text", { column, max: 200 }) };
  }
}

type ParsedRecord = { record: string[]; info: { records: number } };

export async function* readProductCsv(
  file: Buffer,
  ctx: ProductCsvContext,
): AsyncGenerator<RowResult> {
  const { t } = ctx;
  if (file.length === 0) throw new CsvFileError(t("file.empty"));
  assertUtf8(file, t);
  const delimiter = detectDelimiter(firstLine(file));

  const parser = Readable.from([file]).pipe(
    parse({
      bom: true,
      delimiter,
      info: true,
      relax_column_count: true, // a row with too few or too many cells is reported, not thrown
      max_record_size: MAX_RECORD_BYTES,
    }),
  );
  let columns: Columns | null = null;
  let dataRows = 0;
  const seenSkus = new Map<string, number>();
  const attributeSchema = attributeValuesSchema(ctx.definitions, {
    complete: true,
  });
  try {
    for await (const item of parser as AsyncIterable<ParsedRecord>) {
      const { record, info } = item;
      if (columns === null) {
        if (record.every((c) => c.trim() === "")) continue; // blank lines before the header
        columns = readHeader(record, ctx);
        continue;
      }
      // A line of empty cells (";;;;" — Excel leaves them at the end of a sheet) is not a row.
      if (record.every((c) => c.trim() === "")) continue;
      dataRows += 1;
      if (dataRows > MAX_CSV_ROWS) {
        throw new CsvFileError(t("file.tooManyRows", { max: MAX_CSV_ROWS }));
      }
      yield readRow(record, info.records, {
        ctx,
        columns,
        delimiter,
        seenSkus,
        attributeSchema,
      });
    }
  } catch (error) {
    if (error instanceof CsvFileError) throw error;
    const line = (error as { lines?: number }).lines ?? 0;
    throw new CsvFileError(t("file.parse", { line }), { cause: error });
  } finally {
    parser.destroy();
  }
  if (columns === null) throw new CsvFileError(t("file.empty"));
  if (dataRows === 0) throw new CsvFileError(t("file.noRows"));
}

export type CsvValidationSummary = {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  /** At most MAX_REPORT_ISSUES lines; the counts above are exact. */
  issues: CsvIssue[];
  issuesTruncated: boolean;
};

/** The whole file, read once: how many rows are good, and what is wrong with the others. */
export async function validateProductCsv(
  file: Buffer,
  ctx: ProductCsvContext,
): Promise<CsvValidationSummary> {
  const summary: CsvValidationSummary = {
    totalRows: 0,
    validRows: 0,
    invalidRows: 0,
    issues: [],
    issuesTruncated: false,
  };
  for await (const result of readProductCsv(file, ctx)) {
    summary.totalRows += 1;
    if (result.ok) {
      summary.validRows += 1;
      continue;
    }
    summary.invalidRows += 1;
    for (const issue of result.issues) {
      if (summary.issues.length < MAX_REPORT_ISSUES) summary.issues.push(issue);
      else summary.issuesTruncated = true;
    }
  }
  return summary;
}
