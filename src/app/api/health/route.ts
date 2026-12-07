/**
 * GET /api/health (D2-A4) — one of the allowed route handlers (CLAUDE.md rule 5). No login: the deploy
 * script and Docker healthchecks call it.
 *
 *   200  PostgreSQL reachable AND migrations at least at the version bundled in this image
 *        (body status "ok"; or "degraded" when Meilisearch / Mailpit / Garage / the worker / mock-services are
 *        not healthy, or when the database is AHEAD of this image — a rollback past a migration. Still 200:
 *        none of these may fail this response or stop a deploy)
 *   503  database down, or migrations behind this image / unreadable (body status "down") → the deploy gate
 *        fails and deploy.sh starts the previous version again
 *
 * The body holds states only (see src/server/health.ts).
 */
import { healthReport } from "@/server/health";

export async function GET() {
  const report = await healthReport();
  return Response.json(report, {
    status: report.status === "down" ? 503 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
