/**
 * Route handler errors as `application/problem+json` (RFC 9457; CLAUDE.md rule 16).
 *
 *   try { … } catch (error) { return problemFromError(error); }
 *
 * A typed DomainError keeps its status and its message (written for the user). Anything else is logged and
 * answered as a plain 500: never a stack trace, an internal ID or a database message to the client.
 * Statuses beyond the domain's own (400, 413, 415) are for the upload handlers and the payment callback; use
 * `problem()` for them.
 */
import { Conflict, DomainError, Validation } from "@/server/domain/errors";
import { getLogger } from "@/server/logger";

const log = getLogger("http");

export type ProblemStatus =
  400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 500 | 503;

const TITLES: Record<ProblemStatus, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Content",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

type Extra = { reason?: string; fieldErrors?: Record<string, string[]> };

export function problem(
  status: ProblemStatus,
  code: string,
  detail: string,
  extra: Extra = {},
): Response {
  return new Response(
    JSON.stringify({
      type: "about:blank",
      title: TITLES[status],
      status,
      code,
      detail,
      ...extra,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/problem+json",
        "Cache-Control": "no-store",
      },
    },
  );
}

export function problemFromError(error: unknown): Response {
  if (error instanceof DomainError) {
    const extra: Extra = {};
    if (error instanceof Conflict && error.reason) extra.reason = error.reason;
    if (error instanceof Validation) extra.fieldErrors = error.fieldErrors;
    return problem(error.status, error.code, error.message, extra);
  }
  log.error({ err: error }, "unexpected error in a route handler");
  return problem(500, "INTERNAL", "Something went wrong. Please try again.");
}
