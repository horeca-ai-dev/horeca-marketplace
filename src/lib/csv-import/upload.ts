/**
 * Uploading one CSV file from the browser (D8-B5) to POST /api/csv-imports (D6-B2a).
 *
 * - `precheckCsv`: refuses an obviously wrong file BEFORE sending it — by its name and size. The type the browser
 *   reports for a .csv differs between systems (Windows says "application/vnd.ms-excel"), so the extension decides.
 *   A convenience only: the server refuses a binary file by its content and reads the rest in the validation job.
 * - `uploadCsvImport`: XMLHttpRequest, because `fetch` cannot report upload progress.
 * - `csvUploadFailureKey`: the server's answer (problem+json, English) → a catalogue key.
 */
import { MAX_CSV_BYTES } from "@/lib/schemas/csv-import";

export type CsvUploadErrorKey =
  | `imports.new.errors.${
      | "type"
      | "size"
      | "empty"
      | "category"
      | "forbidden"
      | "network"
      | "generic"}`
  | "errors.conflict.message"
  | "errors.conflict.reason.CSV_IMPORT_IN_PROGRESS"
  | "errors.conflict.reason.SUPPLIER_SUSPENDED";

/** The limit as the hint says it: "5 MB". */
export const MAX_CSV_MB = MAX_CSV_BYTES / (1024 * 1024);

export function precheckCsv(file: {
  name: string;
  size: number;
}): CsvUploadErrorKey | null {
  if (!file.name.toLowerCase().endsWith(".csv")) {
    return "imports.new.errors.type";
  }
  if (file.size === 0) return "imports.new.errors.empty";
  if (file.size > MAX_CSV_BYTES) return "imports.new.errors.size";
  return null;
}

export type CsvUploadResult =
  | { ok: true; importId: string }
  /** `status` 0: the request never got an answer (offline, aborted). */
  | { ok: false; status: number; body: unknown };

type ProblemLike = {
  reason?: unknown;
  fieldErrors?: Record<string, unknown>;
} | null;

/** What a refused upload means; "unauthenticated" sends the user to the login page. */
export function csvUploadFailureKey(
  status: number,
  body: unknown,
): CsvUploadErrorKey | "unauthenticated" {
  const problem = body as ProblemLike;
  switch (status) {
    case 0:
      return "imports.new.errors.network";
    case 401:
      return "unauthenticated";
    // 404: not a supplier (the policy answers NotFound to anybody who may not upload at all).
    case 403:
    case 404:
      return "imports.new.errors.forbidden";
    case 409:
      switch (problem?.reason) {
        case "CSV_IMPORT_IN_PROGRESS":
          return "errors.conflict.reason.CSV_IMPORT_IN_PROGRESS";
        case "SUPPLIER_SUSPENDED":
          return "errors.conflict.reason.SUPPLIER_SUSPENDED";
        default:
          return "errors.conflict.message";
      }
    case 413:
      return "imports.new.errors.size";
    case 415:
      return "imports.new.errors.type";
    case 422:
      // The category was deactivated or got sub-categories since the page was drawn; anything else is the file.
      return problem?.fieldErrors && "categoryId" in problem.fieldErrors
        ? "imports.new.errors.category"
        : "imports.new.errors.empty";
    default:
      return "imports.new.errors.generic";
  }
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Sends one file for one category; `onProgress` gets 0–100 as the bytes leave the browser. Never rejects. */
export function uploadCsvImport(
  file: File,
  categoryId: string,
  onProgress: (percent: number) => void,
): Promise<CsvUploadResult> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/csv-imports");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    request.onload = () => {
      const body = parseJson(request.responseText);
      const importId = (body as { id?: unknown } | null)?.id;
      if (request.status === 201 && typeof importId === "string") {
        resolve({ ok: true, importId });
      } else resolve({ ok: false, status: request.status, body });
    };
    request.onerror = () => resolve({ ok: false, status: 0, body: null });
    request.onabort = () => resolve({ ok: false, status: 0, body: null });
    const form = new FormData();
    form.set("categoryId", categoryId);
    form.set("file", file);
    request.send(form);
  });
}
