/**
 * The CSV import screen's view of one import (D8-B5) and the rules the screen draws from its status. The server page
 * builds `ImportView` from the domain row — never the row itself: the file key and the user ids stay on the server.
 *
 *   uploaded / validating   the worker is reading the file    → the page polls; the supplier may cancel
 *   validated               the report waits for the supplier → "Uvezite N ispravnih redova" or cancel
 *   importing               the products are being written    → the page polls; nothing to click (it cannot stop halfway)
 *   completed / failed / cancelled                            → final
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import type { CsvIssue } from "@/lib/schemas/csv-import";
import type { ConflictReason } from "@/server/domain/errors";
import type { importStatus } from "@/server/db/schema";

export type CsvImportStatus = (typeof importStatus.enumValues)[number];

/** The report table shows this many lines; the rest are in the error CSV (the report itself keeps up to 1,000). */
export const REPORT_SHOWN = 100;

export type ImportView = {
  id: string;
  filename: string;
  /** The leaf category's path ("Rashladni uređaji › Frižideri"); null if it is no longer offered. */
  category: string | null;
  status: CsvImportStatus;
  /** Already formatted on the server: "29.11.2026", "14:05". */
  uploadedDate: string;
  uploadedTime: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  createdCount: number;
  updatedCount: number;
  /** Why a `failed` import failed, in Montenegrin (the worker writes it with the CSV translator). */
  errorMessage: string | null;
  /** The first REPORT_SHOWN report lines, in row order. */
  issues: CsvIssue[];
  /** How many report lines there are in all (up to 1,000). */
  issueCount: number;
};

/** The worker is still busy with it: the page re-reads itself until the status moves on. */
export function isRunning(status: CsvImportStatus): boolean {
  return (
    status === "uploaded" || status === "validating" || status === "importing"
  );
}

/** Blocks a new upload (the database allows one such import per supplier). */
export function isActive(status: CsvImportStatus): boolean {
  return isRunning(status) || status === "validated";
}

/** The states cancelCsvImport accepts. */
export function canCancel(status: CsvImportStatus): boolean {
  return (
    status === "uploaded" || status === "validating" || status === "validated"
  );
}

/** The error CSV exists only once the file has been read and some rows did not get in. */
export function hasErrorFile(view: ImportView): boolean {
  return (
    (view.status === "validated" || view.status === "completed") &&
    view.invalidRows > 0
  );
}

export type ImportActionErrorKey =
  | `imports.report.errors.${"notFound" | "forbidden" | "generic"}`
  | "errors.conflict.message"
  | `errors.conflict.reason.${Extract<ConflictReason, "CSV_IMPORT_STATE_INVALID" | "SUPPLIER_SUSPENDED">}`;

export type ImportActionFailure =
  { kind: "unauthenticated" } | { kind: "message"; key: ImportActionErrorKey };

type ActionErrorLike = { code: string; reason?: ConflictReason };

/** One failure (src/lib/actions/classify.ts) → what the import screen says. Every code is a case: a new one fails lint. */
export function importFailure(failure: HandledFailure): ImportActionFailure {
  const message = (key: ImportActionErrorKey) =>
    ({ kind: "message", key }) as const;
  switch (failure.code) {
    case "NOT_FOUND":
      return message("imports.report.errors.notFound");
    case "FORBIDDEN":
      return message("imports.report.errors.forbidden");
    case "CONFLICT":
      switch (failure.reason) {
        case "CSV_IMPORT_STATE_INVALID":
          return message("errors.conflict.reason.CSV_IMPORT_STATE_INVALID");
        case "SUPPLIER_SUSPENDED":
          return message("errors.conflict.reason.SUPPLIER_SUSPENDED");
        default:
          return message("errors.conflict.message");
      }
    // No answer (network), the input itself rejected (the screen only sends ids it was given), or unexpected.
    case "VALIDATION":
    case "NETWORK":
    case "INTERNAL":
      return message("imports.report.errors.generic");
  }
}

/** The result of confirmCsvImportAction / cancelCsvImportAction that has no `data` → what to tell the user. */
export function importActionFailure(
  result: { serverError?: ActionErrorLike } | undefined,
): ImportActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return importFailure(failure);
}
