/**
 * Writing a CSV (D6-B2c) — the template and the error export both end here, so the rules of an export are in ONE place.
 *
 * Excel is the reader that matters, which decides three things: a UTF-8 **BOM** at the start (without it Excel opens the
 * file as Windows-1250 and č ć š ž đ turn into garbage), `;` as the separator (the list separator of a Montenegrin
 * Windows) and CRLF line ends. A cell that holds the separator, a quote or a line break is wrapped in quotes with the
 * quotes doubled — exactly what `csv-parse` (our reader) takes back.
 *
 * **Formula injection** (CLAUDE.md "Security rules"): a spreadsheet runs a cell that starts with `=`, `+`, `-` or `@`
 * (or a tab / carriage return that some versions skip) as a formula, and a supplier's file comes back to the supplier —
 * or to support — as an export. Every such cell gets a single quote in front, which Excel shows as plain text. This
 * applies to EVERY cell of an export, whoever wrote it: names and messages are text a user typed. The price: a legitimate
 * `-12` from an uploaded file comes back as `'-12`, which is the point of an error file (a human fixes it anyway).
 */
import type { Delimiter } from "./cells";

export const CSV_BOM = "﻿";

const FORMULA_START = /^[=+\-@\t\r]/;

/** Makes a cell harmless to a spreadsheet: a cell that would start a formula starts with `'` instead. */
export function neutraliseFormula(cell: string): string {
  return FORMULA_START.test(cell) ? `'${cell}` : cell;
}

export function csvCell(cell: string, delimiter: Delimiter = ";"): string {
  const safe = neutraliseFormula(cell);
  const needsQuotes =
    safe.includes(delimiter) || safe.includes('"') || /[\r\n]/.test(safe);
  return needsQuotes ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A whole file: BOM, rows joined by CRLF, a CRLF at the end. */
export function writeCsv(
  rows: readonly (readonly string[])[],
  delimiter: Delimiter = ";",
): string {
  const lines = rows.map((row) =>
    row.map((cell) => csvCell(cell, delimiter)).join(delimiter),
  );
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}
