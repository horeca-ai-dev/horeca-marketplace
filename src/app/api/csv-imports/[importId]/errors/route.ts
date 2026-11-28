/**
 * GET /api/csv-imports/{importId}/errors (D6-B2c) — one of the allowed route handlers (CLAUDE.md rule 5: the CSV
 * template and error-report downloads of the import). Login required; the supplier's own import (the platform may read
 * any, for support). The actor comes from the session (rule 3).
 *
 *   200  text/csv: the rows that did not get in — `row`, `errors`, then the cells as written — as an attachment
 *   401  not logged in · 404 not your import, or the file is gone
 *   409  nothing to download (no rows with errors, or the file could not be read at all)
 *
 * Errors are application/problem+json. The flow itself is in src/server/http/csv-download.ts.
 */
import { resolveActor } from "@/server/auth/actor";
import { handleCsvImportErrors } from "@/server/http/csv-download";
import { problemFromError } from "@/server/http/problem";

export async function GET(
  _request: Request,
  context: { params: Promise<{ importId: string }> },
) {
  try {
    const actor = await resolveActor();
    const { importId } = await context.params;
    return await handleCsvImportErrors(actor, importId);
  } catch (error) {
    return problemFromError(error);
  }
}
