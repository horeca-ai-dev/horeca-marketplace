/**
 * POST /api/csv-imports (D6-B2a) — one of the allowed route handlers (CLAUDE.md rule 5: "image and CSV upload").
 * Login required; the actor comes from the session (rule 3). multipart/form-data: `file` (a text CSV, ≤ 5 MB) and
 * `categoryId` (the leaf category the file's products belong to).
 *
 *   201  { id, status: "uploaded", filename }   the validation runs in the worker; read the result with the import
 *   401  not logged in · 404 not a supplier · 409 suspended, or an import is already in progress
 *   413  over 5 MB · 415 binary file · 422 no `file`, or no / wrong `categoryId` (or a category that cannot take products)
 *
 * Errors are application/problem+json. The flow itself is in src/server/http/csv-import-upload.ts.
 */
import { resolveActor } from "@/server/auth/actor";
import { handleCsvImportUpload } from "@/server/http/csv-import-upload";
import { problemFromError } from "@/server/http/problem";

export async function POST(request: Request) {
  try {
    const actor = await resolveActor();
    return await handleCsvImportUpload(request, actor);
  } catch (error) {
    return problemFromError(error);
  }
}
