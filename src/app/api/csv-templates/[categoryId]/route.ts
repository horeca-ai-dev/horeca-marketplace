/**
 * GET /api/csv-templates/{categoryId} (D6-B2c) — one of the allowed route handlers (CLAUDE.md rule 5: the CSV template
 * and error-report downloads of the import). Login required (a supplier; the actor comes from the session, rule 3).
 *
 *   200  text/csv: the header of a file for that category (BOM, `;`, CRLF), as an attachment
 *   401  not logged in · 404 not a supplier, or not an active category without sub-categories
 *
 * Errors are application/problem+json. The flow itself is in src/server/http/csv-download.ts.
 */
import { resolveActor } from "@/server/auth/actor";
import { handleCsvTemplate } from "@/server/http/csv-download";
import { problemFromError } from "@/server/http/problem";

export async function GET(
  _request: Request,
  context: { params: Promise<{ categoryId: string }> },
) {
  try {
    const actor = await resolveActor();
    const { categoryId } = await context.params;
    return await handleCsvTemplate(actor, categoryId);
  } catch (error) {
    return problemFromError(error);
  }
}
