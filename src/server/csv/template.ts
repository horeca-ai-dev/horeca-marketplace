/**
 * The CSV template of a category (D6-B2c; decision 10.7): the header the reader of `product-csv.ts` accepts — the fixed
 * columns, then the keys of the category's own and inherited ACTIVE attributes, in the order of the definitions
 * (ancestors first, then by position). The reader builds its list of allowed columns the same way, and a test feeds the
 * template back into it, so the two cannot drift apart.
 *
 * Header only, no example row: a supplier fills the sheet in, and an example row would be one more thing to delete.
 */
import { CSV_FIXED_COLUMNS } from "@/lib/schemas/csv-import";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { writeCsv } from "./write";

export function templateColumns(
  definitions: readonly AttributeDefinition[],
): string[] {
  return [
    ...CSV_FIXED_COLUMNS,
    ...definitions.filter((d) => d.isActive).map((d) => d.key),
  ];
}

export const templateCsv = (columns: readonly string[]): string =>
  writeCsv([columns]);
