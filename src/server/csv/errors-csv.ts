/**
 * The error export of an import (D6-B2c): the rows that did not get in, as a CSV the supplier can fix and upload again.
 *
 * It is built from the STORED FILE, not from the report: the report keeps 1,000 lines at most, the export must be
 * complete. The file is read again with the same reader and against the category as it is now, so an attribute that
 * changed since the import can add or remove a line — the export says what is wrong with the file TODAY.
 *
 * One more source: rows that were valid when read but were not imported (an archived product, a product of another
 * category) are named only in the import's stored report. Those lines are merged in by row number, so the export and
 * the report the supplier saw tell the same story (up to the report's own 1,000-line limit).
 *
 * Columns: `row` (spreadsheet row, header = 1), `errors` (every message of the row, joined by " | "), then the cells of
 * the row exactly as they were written. Every cell is neutralised by `writeCsv` (formula injection).
 */
import type { CsvIssue } from "@/lib/schemas/csv-import";
import { readProductCsv, type ProductCsvContext } from "./product-csv";
import { writeCsv } from "./write";

export type ErrorsExport = {
  /** The whole file, ready to send; empty when no row has an error. */
  csv: string;
  /** How many rows are in it. */
  rows: number;
};

export async function buildErrorsCsv(
  file: Buffer,
  ctx: ProductCsvContext,
  stored: readonly CsvIssue[],
): Promise<ErrorsExport> {
  const storedByRow = new Map<number, string[]>();
  for (const issue of stored) {
    const messages = storedByRow.get(issue.row) ?? [];
    messages.push(issue.message);
    storedByRow.set(issue.row, messages);
  }

  let header: readonly string[] = [];
  const lines: string[][] = [];
  for await (const result of readProductCsv(file, ctx)) {
    const messages = result.ok
      ? []
      : result.issues.map((issue) => issue.message);
    for (const message of storedByRow.get(result.row) ?? []) {
      if (!messages.includes(message)) messages.push(message);
    }
    if (messages.length === 0) continue;
    header = result.header;
    lines.push([String(result.row), messages.join(" | "), ...result.cells]);
  }
  if (lines.length === 0) return { csv: "", rows: 0 };
  return {
    csv: writeCsv([["row", "errors", ...header], ...lines]),
    rows: lines.length,
  };
}
