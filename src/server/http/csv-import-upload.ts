/**
 * The CSV upload, step by step (D6-B2a). Same shape as the image upload (product-image-upload.ts); the route file only
 * resolves the session and calls this, so the whole flow can be tested without Next.js.
 *
 *   1. policy check — before a single byte of the body is read
 *   2. read the body, counting bytes (never more than the limit + the multipart envelope)
 *   3. the `file` field (size, no binary content) and the `categoryId` field
 *   4. store the file in the bucket under a random key  ← external call, outside any transaction (rule 11)
 *   5. ONE transaction: checks + `csv_imports` row + `csv.import` job (createCsvImport)
 *   6. if step 5 fails, delete the object from step 4 (best effort)
 *
 * What the file contains is NOT looked at here (encoding, columns, rows): that is the validation job's work, and its
 * findings reach the supplier as a report. Only what is cheap and certain is refused at the door: too big, empty, or
 * binary (a NUL byte — an .xlsx is a zip). The name the browser sends is kept for display only, cleaned; the object
 * key is a UUID we made.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { MAX_CSV_BYTES } from "@/lib/schemas/csv-import";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { createCsvImport } from "@/server/domain/csv-imports";
import { assertCan } from "@/server/domain/policy";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import { csvImportKey } from "@/server/storage/keys";
import { BodyTooLarge, readBodyLimited } from "./read-body-limited";
import { problem } from "./problem";

const log = getLogger("csv-import-upload");

/** Room for the multipart boundaries and the `categoryId` field around a 5 MB file. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export type CsvUploadDeps = {
  /** Tests pass a fixed id to look for the stored object afterwards. */
  newImportId?: () => string;
};

/** The name the browser sent, made safe to show: no path, no control characters, at most 200 characters. */
export function cleanFilename(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 200);
  return base === "" ? "import.csv" : base;
}

export async function handleCsvImportUpload(
  request: Request,
  actor: Actor,
  deps: CsvUploadDeps = {},
): Promise<Response> {
  // 1. Who may upload.
  assertCan(actor, "csvImport.upload");

  // 2. The body.
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return invalid("file", "Send the file as multipart/form-data.");
  }
  let form: FormData;
  try {
    const body = await readBodyLimited(
      request,
      MAX_CSV_BYTES + MULTIPART_OVERHEAD_BYTES,
    );
    form = await new Response(new Uint8Array(body), {
      headers: { "content-type": contentType },
    }).formData();
  } catch (error) {
    if (error instanceof BodyTooLarge) return tooLarge();
    return invalid("file", "The upload could not be read.");
  }

  // 3. The fields.
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return invalid("file", "Choose a CSV file.");
  }
  if (file.size > MAX_CSV_BYTES) return tooLarge();
  const categoryId = form.get("categoryId");
  if (
    typeof categoryId !== "string" ||
    !z.uuid().safeParse(categoryId).success
  ) {
    return invalid(
      "categoryId",
      "Choose the category of the products in the file.",
    );
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.includes(0)) {
    return problem(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Only a text CSV file is accepted (not a spreadsheet file such as .xlsx).",
    );
  }

  // 4. The bytes first.
  const importId = (deps.newImportId ?? randomUUID)();
  const key = csvImportKey(importId);
  await storage.put(key, bytes, { contentType: "text/csv" });

  // 5. Then the row and the job, together.
  let created;
  try {
    created = await withTx(actor, (tx) =>
      createCsvImport(tx, actor, {
        importId,
        categoryId,
        filename: cleanFilename(file.name),
      }),
    );
  } catch (error) {
    // 6. No row, so no use for the object.
    await storage.delete(key).catch((cleanupError: unknown) => {
      log.error(
        { err: cleanupError, importId },
        "could not delete the object of a failed upload",
      );
    });
    throw error;
  }

  log.info(
    { importId, orgId: actor.orgId, sizeBytes: bytes.length },
    "CSV uploaded",
  );
  return Response.json(
    { id: created.id, status: created.status, filename: created.filename },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

function invalid(field: string, message: string): Response {
  return problem(422, "VALIDATION", message, {
    fieldErrors: { [field]: [message] },
  });
}

function tooLarge(): Response {
  return problem(413, "PAYLOAD_TOO_LARGE", "The file must be at most 5 MB.");
}
