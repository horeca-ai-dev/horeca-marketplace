/**
 * The two CSV downloads (D6-B2c). The route files only resolve the session and call these, so the flow can be tested
 * without Next.js.
 *
 *   template  GET /api/csv-templates/{categoryId}        the header a file for that category must have
 *   errors    GET /api/csv-imports/{importId}/errors     the rows that did not get in, to fix and upload again
 *
 * What a download is made of is decided elsewhere — `src/server/csv/` builds the text (BOM, `;`, CRLF, every cell
 * neutralised against formula injection) and `src/server/domain/csv-exports.ts` reads what it needs from the database.
 * Here: the transaction, the one storage read (outside it, rule 11), and the response headers.
 *
 * Headers: `attachment` with a file name that is safe in a header (an ASCII fallback plus the RFC 5987 UTF-8 form — a
 * supplier's file name may hold č ć š ž đ or anything else), `private, no-store` (the content is one supplier's
 * business), and `nosniff`.
 */
import { buffer } from "node:stream/consumers";
import { csvTranslator } from "@/server/csv/translator";
import { buildErrorsCsv } from "@/server/csv/errors-csv";
import { CsvFileError } from "@/server/csv/product-csv";
import { templateCsv } from "@/server/csv/template";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  getCsvImportForExport,
  getCsvTemplate,
} from "@/server/domain/csv-exports";
import { Conflict, NotFound } from "@/server/domain/errors";
import { storage } from "@/server/storage";

/** `Content-Disposition` (`attachment` unless asked otherwise) for a file name of any kind. */
export function contentDisposition(
  filename: string,
  type: "attachment" | "inline" = "attachment",
): string {
  const ascii =
    filename
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9._ -]/g, "_")
      .replace(/ +/g, "_")
      .slice(0, 100) || "download.csv";
  const utf8 = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export function csvResponse(filename: string, body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": contentDisposition(filename),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function handleCsvTemplate(
  actor: Actor,
  categoryId: string,
): Promise<Response> {
  const template = await withTx(actor, (tx) =>
    getCsvTemplate(tx, actor, categoryId),
  );
  return csvResponse(
    `sablon-${template.slug}.csv`,
    templateCsv(template.columns),
  );
}

/** The name of the uploaded file without its extension, for the name of the export. */
const withoutExtension = (name: string) => name.replace(/\.[^.]*$/, "") || name;

export async function handleCsvImportErrors(
  actor: Actor,
  importId: string,
): Promise<Response> {
  const facts = await withTx(actor, (tx) =>
    getCsvImportForExport(tx, actor, importId),
  );
  const { csvImport } = facts;

  const object = await storage.get(csvImport.fileKey);
  if (!object) throw new NotFound("The uploaded file is no longer available.");
  const file = await buffer(object.body);

  let built;
  try {
    built = await buildErrorsCsv(
      file,
      {
        categoryId: csvImport.categoryId,
        definitions: facts.definitions,
        vatRatesBps: facts.vatRatesBps,
        t: csvTranslator(),
      },
      csvImport.report,
    );
  } catch (error) {
    if (error instanceof CsvFileError) {
      throw new Conflict(error.message, { reason: "CSV_IMPORT_STATE_INVALID" });
    }
    throw error;
  }
  if (built.rows === 0) {
    throw new Conflict("This import has no rows with errors to download.", {
      reason: "CSV_IMPORT_STATE_INVALID",
    });
  }
  return csvResponse(
    `greske-${withoutExtension(csvImport.filename)}.csv`,
    built.csv,
  );
}
