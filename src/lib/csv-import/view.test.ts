/**
 * What the import screen offers in each status (D8-B5). The states must agree with the domain: cancel only where
 * cancelCsvImport accepts it, "active" exactly where the database blocks a second import (CSV_ACTIVE_STATUSES).
 */
import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import { CSV_ACTIVE_STATUSES } from "@/lib/schemas/csv-import";
import { importStatus } from "@/server/db/schema";
import {
  canCancel,
  hasErrorFile,
  importActionFailure,
  isActive,
  isRunning,
  type ImportView,
} from "./view";

const ALL = importStatus.enumValues;

describe("the status rules", () => {
  it("active = the database's one-import-at-a-time statuses", () => {
    expect(ALL.filter(isActive)).toEqual([...CSV_ACTIVE_STATUSES]);
  });

  it("the page polls while the worker is busy, not while the supplier decides", () => {
    expect(ALL.filter(isRunning)).toEqual([
      "uploaded",
      "validating",
      "importing",
    ]);
  });

  it("cancel before the import runs, never during or after it", () => {
    expect(ALL.filter(canCancel)).toEqual([
      "uploaded",
      "validating",
      "validated",
    ]);
  });

  it("every status has its sentence", () => {
    for (const status of ALL) {
      expect(messages.imports.report.state[status], status).toBeTypeOf(
        "string",
      );
    }
  });
});

describe("hasErrorFile", () => {
  const view = (change: Partial<ImportView>): ImportView => ({
    id: "33333333-3333-4333-8333-333333333333",
    filename: "a.csv",
    category: null,
    status: "validated",
    uploadedDate: "29.11.2026",
    uploadedTime: "14:05",
    totalRows: 10,
    validRows: 8,
    invalidRows: 2,
    createdCount: 0,
    updatedCount: 0,
    errorMessage: null,
    issues: [],
    issueCount: 2,
    ...change,
  });

  it("only once the file was read and some rows did not get in", () => {
    expect(hasErrorFile(view({}))).toBe(true);
    expect(hasErrorFile(view({ status: "completed" }))).toBe(true);
    expect(hasErrorFile(view({ invalidRows: 0 }))).toBe(false);
    for (const status of ["validating", "importing", "failed"] as const) {
      expect(hasErrorFile(view({ status })), status).toBe(false);
    }
  });
});

describe("importActionFailure", () => {
  it("maps the action errors to texts", () => {
    expect(importActionFailure(undefined)).toEqual({
      kind: "message",
      key: "imports.report.errors.generic",
    });
    expect(
      importActionFailure({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
    expect(importActionFailure({ serverError: { code: "NOT_FOUND" } })).toEqual(
      { kind: "message", key: "imports.report.errors.notFound" },
    );
    expect(
      importActionFailure({
        serverError: { code: "CONFLICT", reason: "CSV_IMPORT_STATE_INVALID" },
      }),
    ).toEqual({
      kind: "message",
      key: "errors.conflict.reason.CSV_IMPORT_STATE_INVALID",
    });
    expect(
      importActionFailure({
        serverError: { code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" },
      }),
    ).toEqual({
      kind: "message",
      key: "errors.conflict.reason.SUPPLIER_SUSPENDED",
    });
    expect(importActionFailure({ serverError: { code: "CONFLICT" } })).toEqual({
      kind: "message",
      key: "errors.conflict.message",
    });
  });
});
