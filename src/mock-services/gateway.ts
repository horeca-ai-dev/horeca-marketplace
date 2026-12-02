/**
 * The routes of the mock card gateway under `/gateway/` (decision 012 §6; the contract is `gateway-types.ts`).
 *
 *   POST /gateway/payments                     API key (D10-B3b)
 *   GET  /gateway/payments/{id}                API key (D10-B3b)
 *   GET  /gateway/pay/{id}                     hosted card page (D10-A3)
 *   POST /gateway/pay/{id}                     card form submit (D10-A3)
 *   GET  /gateway/admin                        basic auth (D10-B3b)
 *   POST /gateway/admin/replay-last-callback   basic auth (D10-B3b)
 *
 * D10-B3a: the route table is final; every known route answers 501 until its task fills it in. The gateway has its
 * own key (PAYMENT_GATEWAY_API_KEY) — the supplier API key does not apply here. Without a gateway configured
 * (`deps` undefined: the stock-API tests) everything under `/gateway/` is 404, as before.
 */
import type { IncomingHttpHeaders } from "node:http";
import type { Gateway } from "./gateway-types";
import { problem, type ApiResponse } from "./response";

export type GatewayRouteDeps = {
  gateway: Gateway;
  /** PAYMENT_GATEWAY_API_KEY: `Authorization: Bearer <key>` on the API routes. */
  apiKey: string;
  /** Basic auth of the admin page (every environment). */
  admin: { user: string; password: string };
};

export type GatewayRequest = {
  method: string;
  pathname: string;
  headers: IncomingHttpHeaders;
  /** Reads the raw body (size-limited by the server); call it at most once. */
  readBody: () => Promise<string>;
};

type Route = {
  pattern: RegExp;
  methods: readonly string[];
  /** Which task answers it (for the 501 until then). */
  task: "D10-B3b" | "D10-A3";
};

/** Ids are opaque tokens: letters, digits, `_` and `-` only. */
const ID = "([A-Za-z0-9_-]{1,64})";

export const GATEWAY_ROUTES: readonly Route[] = [
  { pattern: /^\/gateway\/payments$/, methods: ["POST"], task: "D10-B3b" },
  {
    pattern: new RegExp(`^/gateway/payments/${ID}$`),
    methods: ["GET"],
    task: "D10-B3b",
  },
  {
    pattern: new RegExp(`^/gateway/pay/${ID}$`),
    methods: ["GET", "POST"],
    task: "D10-A3",
  },
  { pattern: /^\/gateway\/admin$/, methods: ["GET"], task: "D10-B3b" },
  {
    pattern: /^\/gateway\/admin\/replay-last-callback$/,
    methods: ["POST"],
    task: "D10-B3b",
  },
];

export async function handleGateway(
  deps: GatewayRouteDeps | undefined,
  request: GatewayRequest,
): Promise<ApiResponse> {
  if (!deps)
    return problem(404, "Not found", "The mock card gateway is not built yet.");
  const route = GATEWAY_ROUTES.find((r) => r.pattern.test(request.pathname));
  if (!route) return problem(404, "Not found");
  if (!route.methods.includes(request.method))
    return problem(405, "Method not allowed", undefined, {
      headers: { Allow: route.methods.join(", ") },
    });
  return problem(
    501,
    "Not implemented",
    `This gateway route comes with ${route.task}.`,
  );
}
