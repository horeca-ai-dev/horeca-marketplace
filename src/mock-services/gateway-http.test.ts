/**
 * The server's side of the gateway contract (D10-B3a): `/gateway/…` goes to the gateway router with the request, an
 * HTML answer is written as it is (not as JSON), and an oversized body read by a gateway route is a 413. The router
 * is replaced here, because its real routes only answer 501 until D10-B3b / D10-A3.
 */
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLogger } from "@/server/logger";
import type { GatewayRequest, GatewayRouteDeps } from "./gateway";
import { createMockServer, MAX_BODY_BYTES } from "./http";
import { html, json } from "./response";
import { createStockStore } from "./stock-store";

const seen: { method: string; pathname: string; body?: string }[] = [];
vi.mock("./gateway", () => ({
  handleGateway: async (_deps: unknown, request: GatewayRequest) => {
    if (request.pathname === "/gateway/page")
      return html(200, '<p class="banner">TEST — ćčžšđ</p>');
    const body =
      request.method === "POST" ? await request.readBody() : undefined;
    seen.push({ method: request.method, pathname: request.pathname, body });
    return json(200, { ok: true });
  },
}));

const server = createMockServer({
  supplierApiKey: "supplier-key",
  behaviour: {},
  store: createStockStore({ seed: {}, defaultQty: 1, behaviour: {} }),
  log: createLogger({
    level: "silent",
    destination: new Writable({ write: (_chunk, _encoding, done) => done() }),
  }),
  gateway: {} as GatewayRouteDeps,
});
let base = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe("mock-services → gateway router", () => {
  it("an HTML page is sent as it is, as UTF-8 text/html, with its safety headers", async () => {
    const res = await fetch(`${base}/gateway/page`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe('<p class="banner">TEST — ćčžšđ</p>');
  });

  it("the router gets the method, the path and the raw body; the supplier key is not asked for", async () => {
    const res = await fetch(`${base}/gateway/payments`, {
      method: "POST",
      body: '{"amountCents":1}',
    });
    expect(res.status).toBe(200);
    expect(seen.at(-1)).toEqual({
      method: "POST",
      pathname: "/gateway/payments",
      body: '{"amountCents":1}',
    });
  });

  it("a body announced over the limit, read by a gateway route, is 413", async () => {
    // Only the header is sent: the server refuses on Content-Length before any body arrives, so the connection
    // closes cleanly (sending the body too ends in ECONNRESET on Windows — see http.test.ts).
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}/gateway/payments`, {
        method: "POST",
        headers: { "content-length": String(MAX_BODY_BYTES + 1) },
      });
      req.on("response", (res) => {
        res.resume();
        resolve(res.statusCode);
        req.destroy();
      });
      req.on("error", reject);
      req.flushHeaders();
    });
    expect(status).toBe(413);
  });
});
