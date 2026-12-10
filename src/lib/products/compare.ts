/**
 * Product compare (stretch S2, S2-A1) — the pure parts: the selection of up to four products, its URL and stored
 * forms, and the rows of the compare table. No React, no server code, no arithmetic.
 *
 * A selection is a list of product ids in the order they were chosen. It only says WHICH products to show: what
 * the buyer may see is decided by the server when the compare page reads them (`getProductDetail`, RLS), so an
 * id that was typed, edited in the browser's storage or is no longer visible simply shows no column.
 */
import { z } from "zod";
import type { ProductDetail } from "@/lib/schemas/search";

/** At most this many products side by side (TASKS.md S2-A1). */
export const COMPARE_MAX = 4;

/** `/kupac/poredjenje?p=<id>,<id>` — the compare page. */
export const COMPARE_HREF = "/kupac/poredjenje";
export const COMPARE_PARAM = "p";

/** The selection in the tab's sessionStorage: a JSON array of ids. */
export const COMPARE_STORAGE_KEY = "horeca.compare";

const productId = z.uuid();

/** Keeps what can be a selection: valid ids, each once, the first `COMPARE_MAX`, in the order given. */
export function normalizeCompareIds(values: readonly unknown[]): string[] {
  const ids: string[] = [];
  for (const value of values) {
    const parsed = productId.safeParse(value);
    if (!parsed.success) continue;
    const id = parsed.data.toLowerCase();
    if (!ids.includes(id)) ids.push(id);
    if (ids.length === COMPARE_MAX) break;
  }
  return ids;
}

/**
 * What ticking or unticking one product does. `full`: a fifth product is NOT added — the selection is returned
 * unchanged and the screen says why.
 */
export type CompareToggle = {
  selected: string[];
  change: "added" | "removed" | "full";
};

export function toggleCompare(
  selected: readonly string[],
  id: string,
): CompareToggle {
  if (selected.includes(id)) {
    return {
      selected: selected.filter((other) => other !== id),
      change: "removed",
    };
  }
  if (selected.length >= COMPARE_MAX) {
    return { selected: [...selected], change: "full" };
  }
  return { selected: [...selected, id], change: "added" };
}

/** What the storage holds → a selection. Untrusted (anybody can edit it): anything unexpected is dropped. */
export function parseStoredCompare(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? normalizeCompareIds(value) : [];
  } catch {
    return [];
  }
}

/** The ids of the compare page's URL: `p=a,b` (a repeated `p` is read too). */
export function readCompareParam(query: URLSearchParams): string[] {
  return normalizeCompareIds(
    query.getAll(COMPARE_PARAM).flatMap((value) => value.split(",")),
  );
}

/** The value of `p` for these ids — the one spelling the compare page keeps in its URL. */
export function compareParamValue(ids: readonly string[]): string {
  return ids.join(",");
}

export function compareHref(ids: readonly string[]): string {
  if (ids.length === 0) return COMPARE_HREF;
  const params = new URLSearchParams({
    [COMPARE_PARAM]: compareParamValue(ids),
  });
  // A comma needs no escaping in a query string; unescaped, the address stays readable.
  return `${COMPARE_HREF}?${params.toString().replaceAll("%2C", ",")}`;
}

/** `true` when the cells of one row do not all say the same (`null` = this product has no value). */
export function valuesDiffer(
  values: readonly (string | number | boolean | null)[],
): boolean {
  return values.some((value) => value !== values[0]);
}

type Attribute = ProductDetail["attributes"][number];

/** One attribute of the compare table: a cell per product, in the products' order; `null` = no value. */
export type CompareAttributeRow = {
  id: string;
  label: string;
  cells: (Attribute | null)[];
  /** Mark the row „Razlikuje se“. */
  differs: boolean;
};

/**
 * The attribute rows of the products, which may be of different categories: the union of their attributes, in
 * the order they first appear (the first product's definitions, then what the next ones add).
 *
 * Two attributes are the same row only when key, label AND unit agree — categories that do not share a parent
 * may use one key for different things, and "5" under „Kapacitet (l)“ must not sit next to "5" under „Kapacitet
 * (kg)“.
 */
export function buildAttributeRows(
  products: readonly Pick<ProductDetail, "attributes">[],
): CompareAttributeRow[] {
  const rows = new Map<string, CompareAttributeRow>();
  products.forEach((product, column) => {
    for (const attribute of product.attributes) {
      const id = JSON.stringify([
        attribute.key,
        attribute.label,
        attribute.unit,
      ]);
      let row = rows.get(id);
      if (!row) {
        row = {
          id,
          label: attribute.label,
          cells: products.map(() => null),
          differs: false,
        };
        rows.set(id, row);
      }
      row.cells[column] = attribute;
    }
  });
  return [...rows.values()].map((row) => ({
    ...row,
    differs: valuesDiffer(row.cells.map((cell) => cell?.value ?? null)),
  }));
}
