/**
 * The CSV upload's browser-side checks and the meaning of each server answer (D8-B5). The request itself is a plain
 * XMLHttpRequest; the route is tested in tests/integration (csv-import-upload).
 */
import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import { MAX_CSV_BYTES } from "@/lib/schemas/csv-import";
import { csvUploadFailureKey, MAX_CSV_MB, precheckCsv } from "./upload";

describe("precheckCsv", () => {
  it("accepts a .csv of any case up to the limit", () => {
    expect(precheckCsv({ name: "proizvodi.csv", size: 10 })).toBeNull();
    expect(precheckCsv({ name: "IZVOZ.CSV", size: MAX_CSV_BYTES })).toBeNull();
  });

  it("refuses another extension, an empty file and one over the limit", () => {
    expect(precheckCsv({ name: "proizvodi.xlsx", size: 10 })).toBe(
      "imports.new.errors.type",
    );
    expect(precheckCsv({ name: "csv", size: 10 })).toBe(
      "imports.new.errors.type",
    );
    expect(precheckCsv({ name: "a.csv", size: 0 })).toBe(
      "imports.new.errors.empty",
    );
    expect(precheckCsv({ name: "a.csv", size: MAX_CSV_BYTES + 1 })).toBe(
      "imports.new.errors.size",
    );
  });

  it("states the limit in megabytes", () => {
    expect(MAX_CSV_MB).toBe(5);
  });
});

describe("csvUploadFailureKey", () => {
  it("maps each answer of POST /api/csv-imports", () => {
    expect(csvUploadFailureKey(0, null)).toBe("imports.new.errors.network");
    expect(csvUploadFailureKey(401, null)).toBe("unauthenticated");
    expect(csvUploadFailureKey(404, null)).toBe("imports.new.errors.forbidden");
    expect(csvUploadFailureKey(413, null)).toBe("imports.new.errors.size");
    expect(csvUploadFailureKey(415, null)).toBe("imports.new.errors.type");
    expect(csvUploadFailureKey(500, null)).toBe("imports.new.errors.generic");
  });

  it("409: an import in progress and a suspension have their own text", () => {
    expect(csvUploadFailureKey(409, { reason: "CSV_IMPORT_IN_PROGRESS" })).toBe(
      "errors.conflict.reason.CSV_IMPORT_IN_PROGRESS",
    );
    expect(csvUploadFailureKey(409, { reason: "SUPPLIER_SUSPENDED" })).toBe(
      "errors.conflict.reason.SUPPLIER_SUSPENDED",
    );
    expect(csvUploadFailureKey(409, {})).toBe("errors.conflict.message");
  });

  it("422: a category that can no longer take products, else the file", () => {
    expect(
      csvUploadFailureKey(422, { fieldErrors: { categoryId: ["x"] } }),
    ).toBe("imports.new.errors.category");
    expect(csvUploadFailureKey(422, { fieldErrors: { file: ["x"] } })).toBe(
      "imports.new.errors.empty",
    );
    expect(csvUploadFailureKey(422, null)).toBe("imports.new.errors.empty");
  });

  it("every key it can answer has a catalogue text", () => {
    const answers: [number, unknown][] = [
      [0, null],
      [404, null],
      [409, { reason: "CSV_IMPORT_IN_PROGRESS" }],
      [409, { reason: "SUPPLIER_SUSPENDED" }],
      [409, {}],
      [413, null],
      [415, null],
      [422, { fieldErrors: { categoryId: [] } }],
      [422, null],
      [500, null],
    ];
    for (const [status, body] of answers) {
      const key = csvUploadFailureKey(status, body);
      const text = key
        .split(".")
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown>)[part],
          messages,
        );
      expect(typeof text, key).toBe("string");
    }
  });
});
