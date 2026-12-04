/**
 * The routes of the mock card gateway under `/gateway/` (decision 012 §6; the contract is `gateway-types.ts`).
 *
 *   POST /gateway/payments                     API key        gateway-api.ts (D10-B3b)
 *   GET  /gateway/payments/{id}                API key        gateway-api.ts (D10-B3b)
 *   POST /gateway/payments/{id}/refunds        API key        gateway-api.ts (D12-B1)
 *   GET  /gateway/pay/{id}                     hosted page    gateway-page.ts (D10-A3)
 *   POST /gateway/pay/{id}                     card form      gateway-page.ts (D10-A3)
 *   GET  /gateway/admin                        basic auth     gateway-api.ts (D10-B3b)
 *   POST /gateway/admin/replay-last-callback   basic auth     gateway-api.ts (D10-B3b)
 *
 * A route without a `handle` answers 501 naming the task that fills it in. The gateway has its own key
 * (PAYMENT_GATEWAY_API_KEY) — the supplier API key does not apply here. Without a gateway configured (`deps`
 * undefined: the stock-API tests) everything under `/gateway/` is 404.
 */
import type { IncomingHttpHeaders } from "node:http";
import {
  adminRoute,
  createPaymentRoute,
  getPaymentRoute,
  refundPaymentRoute,
} from "./gateway-api";
import { payPage } from "./gateway-page";
import type { Gateway } from "./gateway-types";
import { problem, type ApiResponse } from "./response";

export type GatewayRouteDeps = {
  gateway: Gateway;
  /** PAYMENT_GATEWAY_API_KEY: `Authorization: Bearer <key>` on the API routes. */
  apiKey: string;
  /** Basic auth of the admin page; `undefined` (not configured) closes the admin: 404. */
  admin?: { user: string; password: string };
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
  /** Which task answers it (the 501 says so while `handle` is missing). */
  task: "D10-B3b" | "D10-A3" | "D12-B1";
  /** `id` = the route's `{id}`, when it has one. */
  handle?: (
    deps: GatewayRouteDeps,
    request: GatewayRequest,
    id: string,
  ) => ApiResponse | Promise<ApiResponse>;
};

/** Ids are opaque tokens: letters, digits, `_` and `-` only. */
const ID = "([A-Za-z0-9_-]{1,64})";

export const GATEWAY_ROUTES: readonly Route[] = [
  {
    pattern: /^\/gateway\/payments$/,
    methods: ["POST"],
    task: "D10-B3b",
    handle: createPaymentRoute,
  },
  {
    pattern: new RegExp(`^/gateway/payments/${ID}$`),
    methods: ["GET"],
    task: "D10-B3b",
    handle: getPaymentRoute,
  },
  {
    pattern: new RegExp(`^/gateway/payments/${ID}/refunds$`),
    methods: ["POST"],
    task: "D12-B1",
    handle: refundPaymentRoute,
  },
  {
    pattern: new RegExp(`^/gateway/pay/${ID}$`),
    methods: ["GET", "POST"],
    task: "D10-A3",
    handle: payPage,
  },
  {
    pattern: /^\/gateway\/admin$/,
    methods: ["GET"],
    task: "D10-B3b",
    handle: (deps, request) => adminRoute(deps, request, "page"),
  },
  {
    pattern: /^\/gateway\/admin\/replay-last-callback$/,
    methods: ["POST"],
    task: "D10-B3b",
    handle: (deps, request) => adminRoute(deps, request, "replay"),
  },
];

export async function handleGateway(
  deps: GatewayRouteDeps | undefined,
  request: GatewayRequest,
): Promise<ApiResponse> {
  if (!deps)
    return problem(404, "Not found", "The mock card gateway is not built yet.");
  let id = "";
  const route = GATEWAY_ROUTES.find((r) => {
    const match = r.pattern.exec(request.pathname);
    if (match) id = match[1] ?? "";
    return match !== null;
  });
  if (!route) return problem(404, "Not found");
  if (!route.methods.includes(request.method))
    return problem(405, "Method not allowed", undefined, {
      headers: { Allow: route.methods.join(", ") },
    });
  if (!route.handle)
    return problem(
      501,
      "Not implemented",
      `This gateway route comes with ${route.task}.`,
    );
  return route.handle(deps, request, id);
}
