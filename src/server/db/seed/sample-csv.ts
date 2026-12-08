/**
 * Sample CSV files for the product import (D10-A4), generated from the seed products — so a demo or a manual test
 * can upload a realistic file without typing one. Written to docs/samples/csv/ by `pnpm samples:csv`; a unit test
 * checks the committed files are exactly what this produces and that the real reader (src/server/csv/product-csv.ts)
 * accepts / reports them as described below.
 *
 * Both files are for ONE category — an import is always for one leaf category, and the header may hold only that
 * category's columns: Supplier B (`supplier-b`, Sto & Stil) · `tableware.glasses`.
 *
 *   supplier-b-glasses.csv         `;` separator, decimal COMMA in prices (allowed in `;` files). Supplier B's
 *                                  non-archived glasses with their EXISTING SKUs and an empty `status` cell: importing
 *                                  it is an upsert that changes nothing ("updated N, created 0") and keeps every status,
 *                                  so it can be imported again and again.
 *   supplier-b-glasses-errors.csv  `,` separator (so the decimal-comma rule can be shown): two good rows (existing
 *                                  SKUs, dot prices), then one bad row per validation error in SAMPLE_ERROR_ROWS —
 *                                  each bad row has exactly ONE problem.
 *
 * Pure: no database, no file system (the script writes the files).
 */
import type { AttributeDefinition } from "@/server/domain/attributes";
import type { Delimiter } from "@/server/csv/cells";
import { templateColumns } from "@/server/csv/template";
import { writeCsv } from "@/server/csv/write";
import { flattenCategories } from "./catalogue-data";
import {
  DEMO_PRODUCTS,
  demoProductStatus,
  demoVatRateBps,
  type ProductSeed,
} from "./product-data";

export const SAMPLE_SUPPLIER = "supplier-b";
export const SAMPLE_CATEGORY = "tableware.glasses";

export const SAMPLE_CLEAN_FILE = "supplier-b-glasses.csv";
export const SAMPLE_ERRORS_FILE = "supplier-b-glasses-errors.csv";

/**
 * The definitions of a seed category as `loadAttributeDefinitions` returns them: the ancestors' first, then the
 * category's own, each in seed order (the seed stores the array index as the position).
 */
export function seedDefinitionsOf(path: string): AttributeDefinition[] {
  const flat = flattenCategories();
  const parts = path.split(".");
  return parts.flatMap((_, i) => {
    const ancestor = flat.find(
      (c) => c.path === parts.slice(0, i + 1).join("."),
    );
    return (ancestor?.attributes ?? []).map((a) => ({
      key: a.key,
      label: a.label,
      type: a.type,
      unit: a.unit ?? null,
      required: a.required,
      options: a.options ?? null,
      minValue: a.min === undefined ? null : String(a.min),
      maxValue: a.max === undefined ? null : String(a.max),
      isActive: true,
    }));
  });
}

/** The seed products the samples are made of: Supplier B's glasses that an import may update (not archived). */
export function sampleProducts(): ProductSeed[] {
  return (DEMO_PRODUCTS[SAMPLE_SUPPLIER] ?? []).filter(
    (p) =>
      p.category === SAMPLE_CATEGORY && demoProductStatus(p) !== "archived",
  );
}

/** Cents → euros as a person writes them: "0,95" in a `;` file, "0.95" in a `,` file. */
function priceText(cents: number, delimiter: Delimiter): string {
  const euros = Math.floor(cents / 100);
  const rest = String(cents % 100).padStart(2, "0");
  return `${euros}${delimiter === ";" ? "," : "."}${rest}`;
}

function attributeText(value: string | number | boolean | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** One product as a row of the template's columns. */
function productRow(
  product: ProductSeed,
  columns: readonly string[],
  delimiter: Delimiter,
): Record<string, string> {
  const fixed: Record<string, string> = {
    sku: product.sku,
    name: product.name,
    description: product.description ?? "",
    brand: product.brand ?? "",
    gtin: "",
    mpn: "",
    unit: product.unit,
    min_order_qty: String(product.minOrderQty),
    order_step: String(product.orderStep),
    base_price: priceText(product.basePriceCents, delimiter),
    vat_rate_bps: String(demoVatRateBps(product)),
    status: "", // empty: an existing product keeps its status
  };
  return Object.fromEntries(
    columns.map((column) => [
      column,
      column in fixed
        ? fixed[column]!
        : attributeText(product.attributes[column]),
    ]),
  );
}

const toCells = (row: Record<string, string>, columns: readonly string[]) =>
  columns.map((column) => row[column] ?? "");

/** The template's header of the sample category (fixed columns, then the attribute keys). */
export function sampleColumns(): string[] {
  return templateColumns(seedDefinitionsOf(SAMPLE_CATEGORY));
}

export function cleanSampleCsv(): string {
  const columns = sampleColumns();
  const rows = sampleProducts().map((p) =>
    toCells(productRow(p, columns, ";"), columns),
  );
  return writeCsv([columns, ...rows], ";");
}

/**
 * The bad rows of the errors file, in file order. `change` is applied to a copy of a good row; `message` names the
 * key under `csv.row` in messages/sr-Latn-ME.json that the reader reports for it (the test checks every one).
 */
export const SAMPLE_ERROR_ROWS: {
  sku: string;
  change: Record<string, string>;
  column: string;
  message: string;
}[] = [
  { sku: "SS-2901", change: { name: "" }, column: "name", message: "required" },
  { sku: "SS 2902!", change: {}, column: "sku", message: "sku" },
  // The SKU of the first good row again.
  { sku: "", change: {}, column: "sku", message: "duplicateSku" },
  {
    sku: "SS-2904",
    change: { unit: "komad" },
    column: "unit",
    message: "unit",
  },
  {
    sku: "SS-2905",
    change: { base_price: "12.999" },
    column: "base_price",
    message: "price",
  },
  {
    sku: "SS-2906",
    change: { base_price: "0,95" },
    column: "base_price",
    message: "decimalComma",
  },
  {
    sku: "SS-2907",
    change: { vat_rate_bps: "2000" },
    column: "vat_rate_bps",
    message: "vat",
  },
  {
    sku: "SS-2908",
    change: { min_order_qty: "10", order_step: "12" },
    column: "min_order_qty",
    message: "quantity",
  },
  {
    sku: "SS-2909",
    change: { order_step: "0" },
    column: "order_step",
    message: "integer",
  },
  {
    sku: "SS-2910",
    change: { gtin: "12345" },
    column: "gtin",
    message: "gtin",
  },
  {
    sku: "SS-2911",
    change: { status: "published" },
    column: "status",
    message: "status",
  },
  {
    sku: "SS-2912",
    change: { volume_ml: "5000" },
    column: "volume_ml",
    message: "numberBetween",
  },
  {
    sku: "SS-2913",
    change: { volume_ml: "300ml" },
    column: "volume_ml",
    message: "numberUnit",
  },
  {
    sku: "SS-2914",
    change: { glass_type: "mug" },
    column: "glass_type",
    message: "enum",
  },
  {
    sku: "SS-2915",
    change: { dishwasher_safe: "maybe" },
    column: "dishwasher_safe",
    message: "boolean",
  },
  // Written with only the first five cells: the whole row is refused.
  { sku: "SS-2916", change: {}, column: "", message: "cellCount" },
];

/** How many good rows come before the bad ones in the errors file. */
export const SAMPLE_ERRORS_GOOD_ROWS = 2;

export function errorsSampleCsv(): string {
  const columns = sampleColumns();
  const products = sampleProducts();
  const good = products.slice(0, SAMPLE_ERRORS_GOOD_ROWS);
  const base = products[0]!;
  const rows = good.map((p) => toCells(productRow(p, columns, ","), columns));
  for (const bad of SAMPLE_ERROR_ROWS) {
    const row = {
      ...productRow(base, columns, ","),
      sku: bad.sku === "" ? base.sku : bad.sku,
      ...bad.change,
    };
    const cells = toCells(row, columns);
    rows.push(bad.message === "cellCount" ? cells.slice(0, 5) : cells);
  }
  return writeCsv([columns, ...rows], ",");
}
