/**
 * The HTTP side of the mock card gateway that our platform and the admin use (D10-B3b; routes in `gateway.ts`):
 *
 *   POST /gateway/payments                     Bearer PAYMENT_GATEWAY_API_KEY + Idempotency-Key → 200 GatewayPayment
 *   GET  /gateway/payments/{id}                Bearer key → 200 GatewayPayment | 404
 *   POST /gateway/payments/{id}/refunds        Bearer key + Idempotency-Key → 200 GatewayRefund | 404 | 409 (D12-B1)
 *   GET  /gateway/admin                        basic auth → a page: the last event + "replay last callback"
 *   POST /gateway/admin/replay-last-callback   basic auth → the same event again (same id, new signature)
 *
 * The key is checked before anything about the request is revealed. The admin is closed (404) when no admin
 * credentials are configured. No body and no header is ever logged.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { isAuthorized } from "./auth";
import type { GatewayRequest, GatewayRouteDeps } from "./gateway";
import { IdempotencyConflict } from "./gateway-service";
import {
  createPaymentSchema,
  createRefundSchema,
  type ReplayResult,
} from "./gateway-types";
import { html, json, problem, type ApiResponse } from "./response";

const unauthorized = () =>
  problem(401, "Unauthorized", undefined, {
    headers: { "WWW-Authenticate": "Bearer" },
  });

/** Printable ASCII, like the keys our platform generates (a UUID); bounded so it cannot grow the memory map. */
const idempotencyKeySchema = z
  .string()
  .regex(/^[\x21-\x7e]{1,255}$/, "must be 1–255 printable characters");

/**
 * The key, the Idempotency-Key and the JSON body of a POST, validated with `schema` — or the error response
 * (401 / 400 / 422). The key is checked before anything about the request is revealed.
 */
async function keyedBody<T>(
  deps: GatewayRouteDeps,
  request: GatewayRequest,
  schema: z.ZodType<T>,
): Promise<
  { ok: true; key: string; data: T } | { ok: false; response: ApiResponse }
> {
  if (!isAuthorized(header(request, "authorization"), deps.apiKey))
    return { ok: false, response: unauthorized() };
  const key = idempotencyKeySchema.safeParse(
    header(request, "idempotency-key"),
  );
  if (!key.success)
    return {
      ok: false,
      response: problem(
        400,
        "Bad request",
        "The Idempotency-Key header is missing or invalid.",
      ),
    };
  let body: unknown;
  try {
    body = JSON.parse(await request.readBody());
  } catch (err) {
    if (err instanceof SyntaxError)
      return {
        ok: false,
        response: problem(400, "Bad request", "The body is not valid JSON."),
      };
    throw err; // e.g. the body is too large: http.ts answers 413
  }
  const input = schema.safeParse(body);
  if (!input.success)
    // The same shape as the stock API's 422 (supplier-api.ts).
    return {
      ok: false,
      response: problem(422, "Invalid input", undefined, {
        errors: input.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      }),
    };
  return { ok: true, key: key.data, data: input.data };
}

export async function createPaymentRoute(
  deps: GatewayRouteDeps,
  request: GatewayRequest,
): Promise<ApiResponse> {
  const parsed = await keyedBody(deps, request, createPaymentSchema);
  if (!parsed.ok) return parsed.response;
  try {
    return json(200, deps.gateway.createPayment(parsed.data, parsed.key));
  } catch (err) {
    if (err instanceof IdempotencyConflict)
      return problem(
        409,
        "Conflict",
        "This Idempotency-Key was used with a different payment.",
      );
    throw err;
  }
}

export function getPaymentRoute(
  deps: GatewayRouteDeps,
  request: GatewayRequest,
  id: string,
): ApiResponse {
  if (!isAuthorized(header(request, "authorization"), deps.apiKey))
    return unauthorized();
  const payment = deps.gateway.getPayment(id);
  return payment ? json(200, payment) : problem(404, "Not found");
}

/** A refund of a succeeded payment (D12-B1): 200 the refund · 404 no such payment · 409 not refundable / key reused. */
export async function refundPaymentRoute(
  deps: GatewayRouteDeps,
  request: GatewayRequest,
  id: string,
): Promise<ApiResponse> {
  const parsed = await keyedBody(deps, request, createRefundSchema);
  if (!parsed.ok) return parsed.response;
  try {
    const result = deps.gateway.refundPayment(id, parsed.data, parsed.key);
    if (result.outcome === "refunded") return json(200, result.refund);
    if (result.outcome === "not_found") return problem(404, "Not found");
    return problem(
      409,
      "Conflict",
      result.reason === "not_paid"
        ? "Only a succeeded payment can be refunded."
        : "The amount is more than is left to refund.",
      { reason: result.reason },
    );
  } catch (err) {
    if (err instanceof IdempotencyConflict)
      return problem(
        409,
        "Conflict",
        "This Idempotency-Key was used with a different refund.",
      );
    throw err;
  }
}

// ───────────────────────── admin ─────────────────────────

/** The admin's credentials from the environment: both or neither (the admin is then closed). Throws on one only. */
export function adminCredentials(
  user: string | undefined,
  password: string | undefined,
): GatewayRouteDeps["admin"] {
  if (user === undefined && password === undefined) return undefined;
  if (user === undefined || password === undefined)
    throw new Error(
      "Set both MOCK_GATEWAY_ADMIN_USER and MOCK_GATEWAY_ADMIN_PASSWORD, or neither (admin closed)",
    );
  return { user, password };
}

const sha256 = (value: string) => createHash("sha256").update(value).digest();

/** `Authorization: Basic base64(user:password)`, both parts compared in constant time (hashed first). */
export function isAdmin(
  authorizationHeader: string | undefined,
  admin: GatewayRouteDeps["admin"],
): boolean {
  if (!admin) return false;
  const match = /^Basic ([A-Za-z0-9+/=]+)$/.exec(authorizationHeader ?? "");
  const decoded = match
    ? Buffer.from(match[1]!, "base64").toString("utf8")
    : "";
  const colon = decoded.indexOf(":");
  const user = colon < 0 ? "" : decoded.slice(0, colon);
  const password = colon < 0 ? "" : decoded.slice(colon + 1);
  // Both comparisons always run, so a wrong user name is not faster than a wrong password.
  const userOk = timingSafeEqual(sha256(user), sha256(admin.user));
  const passwordOk = timingSafeEqual(sha256(password), sha256(admin.password));
  return match !== null && colon >= 0 && userOk && passwordOk;
}

const adminChallenge = () =>
  problem(401, "Unauthorized", undefined, {
    headers: {
      "WWW-Authenticate": 'Basic realm="mock gateway admin", charset="UTF-8"',
    },
  });

/** Escapes a value for HTML text and attributes. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function adminPage(result: ReplayResult | null): string {
  const message =
    result === null
      ? ""
      : result.outcome === "nothing_to_replay"
        ? "<p><strong>Nothing to replay yet:</strong> no payment has been completed or refunded since the last restart.</p>"
        : `<p><strong>Replayed</strong> event <code>${escapeHtml(result.eventId)}</code>: ${
            result.delivered
              ? "delivered (2xx)."
              : "NOT delivered (no 2xx answer)."
          }</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mock gateway admin</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}
.banner{background:#fde68a;padding:.5rem 1rem;font-weight:600}button{font:inherit;padding:.5rem 1rem}</style></head>
<body><p class="banner">TEST — mock card gateway, no real money</p>
<h1>Mock gateway admin</h1>
${message}
<p>Sends the most recent payment or refund event again: the same event id with a new signature. Our platform must process it
only once (dedupe by event id).</p>
<form method="post" action="/gateway/admin/replay-last-callback"><button type="submit">Replay last callback</button></form>
</body></html>`;
}

/**
 * A form POST protected by basic auth can be sent by another site from the admin's browser (CSRF). The replay is
 * harmless by design, but refuse it anyway when the browser says it comes from somewhere else.
 */
function fromElsewhere(request: GatewayRequest): boolean {
  const origin = header(request, "origin");
  const host = header(request, "host");
  if (!origin || origin === "null") return origin === "null";
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

export async function adminRoute(
  deps: GatewayRouteDeps,
  request: GatewayRequest,
  action: "page" | "replay",
): Promise<ApiResponse> {
  // No credentials configured: the admin does not exist (fail closed).
  if (!deps.admin) return problem(404, "Not found");
  if (!isAdmin(header(request, "authorization"), deps.admin))
    return adminChallenge();
  if (action === "page") return html(200, adminPage(null));
  if (fromElsewhere(request))
    return problem(403, "Forbidden", "Cross-site request refused.");
  return html(200, adminPage(await deps.gateway.replayLastCallback()));
}

function header(request: GatewayRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
