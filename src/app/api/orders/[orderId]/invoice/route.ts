/**
 * GET /api/orders/{orderId}/invoice (D13-B1) — one of the allowed route handlers (CLAUDE.md rule 5: PDF download).
 * The order's pro-forma PDF (the platform part, decision 012 §5) for the buyer (own order) and the platform. The actor
 * comes from the session (rule 3).
 *
 *   200  application/pdf, inline
 *   303  not logged in → /prijava (the link is in an e-mail, so a browser without a session lands here)
 *   404  a supplier, another buyer's order, a malformed id, or an order without a pro-forma
 *   503  not rendered yet (or the file is lost): the render job is enqueued again; `Retry-After`
 *
 * Errors are application/problem+json. The flow itself is in src/server/http/invoice-download.ts.
 */
import { resolveActor } from "@/server/auth/actor";
import { Unauthenticated } from "@/server/domain/errors";
import { handleInvoiceDownload } from "@/server/http/invoice-download";
import { problemFromError } from "@/server/http/problem";

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const actor = await resolveActor();
    const { orderId } = await context.params;
    return await handleInvoiceDownload(actor, orderId);
  } catch (error) {
    if (error instanceof Unauthenticated) {
      return Response.redirect(new URL("/prijava", request.url), 303);
    }
    return problemFromError(error);
  }
}
