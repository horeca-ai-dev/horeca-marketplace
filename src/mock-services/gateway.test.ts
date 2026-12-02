/** D10-B3a: the gateway contract — input schema, route table, the stub; the real behaviour is D10-B3b / D10-A3. */
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "@/server/logger";
import {
  GATEWAY_ROUTES,
  handleGateway,
  type GatewayRequest,
  type GatewayRouteDeps,
} from "./gateway";
import { createGateway } from "./gateway-service";
import { createPaymentSchema, TEST_CARDS } from "./gateway-types";
import { html } from "./response";

const log = createLogger({
  level: "silent",
  destination: new Writable({ write: (_chunk, _encoding, done) => done() }),
});
const gateway = createGateway({
  publicUrl: "http://127.0.0.1:4010",
  webhookSecret: "x".repeat(32),
  log,
});
const deps: GatewayRouteDeps = {
  gateway,
  apiKey: "gateway-key",
  admin: { user: "admin", password: "secret" },
};
const request = (method: string, pathname: string): GatewayRequest => ({
  method,
  pathname,
  headers: {},
  readBody: async () => "",
});

const valid = {
  amountCents: 5055,
  currency: "EUR" as const,
  reference: "11111111-1111-4111-8111-111111111111",
  returnUrl: "https://horeca.example/buyer/orders/1/payment",
  callbackUrl: "http://web:3000/api/payments/callback",
  description: "Porudžbina ORD-2026-000123",
};

describe("createPaymentSchema", () => {
  it("accepts a complete payment", () => {
    expect(createPaymentSchema.parse(valid)).toEqual(valid);
  });

  it("refuses unknown keys, another currency and non-integer or non-positive cents", () => {
    for (const bad of [
      { ...valid, card: "4242424242424242" },
      { ...valid, currency: "USD" },
      { ...valid, amountCents: 0 },
      { ...valid, amountCents: -1 },
      { ...valid, amountCents: 10.5 },
      { ...valid, amountCents: "5055" },
    ]) {
      expect(createPaymentSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("URLs must be http(s); texts have limits", () => {
    for (const bad of [
      { ...valid, returnUrl: "javascript:alert(1)" },
      { ...valid, callbackUrl: "file:///etc/passwd" },
      { ...valid, returnUrl: "not a url" },
      { ...valid, reference: "" },
      { ...valid, description: "x".repeat(141) },
    ]) {
      expect(createPaymentSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("the two documented test cards", () => {
    expect(TEST_CARDS).toEqual({
      success: "4242424242424242",
      declined: "4000000000000002",
    });
  });
});

describe("gateway routes (stubs until D10-B3b / D10-A3)", () => {
  it("without a gateway everything under /gateway/ is 404, as before", async () => {
    for (const path of ["/gateway", "/gateway/payments", "/gateway/admin"]) {
      expect(
        (await handleGateway(undefined, request("GET", path))).status,
      ).toBe(404);
    }
  });

  it("every known route answers 501 naming its task", async () => {
    const cases: [string, string, string][] = [
      ["POST", "/gateway/payments", "D10-B3b"],
      ["GET", "/gateway/payments/pay_abc123", "D10-B3b"],
      ["GET", "/gateway/pay/pay_abc123", "D10-A3"],
      ["POST", "/gateway/pay/pay_abc123", "D10-A3"],
      ["GET", "/gateway/admin", "D10-B3b"],
      ["POST", "/gateway/admin/replay-last-callback", "D10-B3b"],
    ];
    for (const [method, path, task] of cases) {
      const response = await handleGateway(deps, request(method, path));
      expect([
        response.status,
        (response.body as { detail: string }).detail,
      ]).toEqual([501, `This gateway route comes with ${task}.`]);
    }
    expect(GATEWAY_ROUTES).toHaveLength(cases.length - 1);
  });

  it("a wrong method is 405 with Allow; an unknown path or a malformed id is 404", async () => {
    const wrong = await handleGateway(
      deps,
      request("DELETE", "/gateway/pay/pay_1"),
    );
    expect([wrong.status, wrong.headers?.Allow]).toEqual([405, "GET, POST"]);
    expect(
      (await handleGateway(deps, request("GET", "/gateway/payments"))).status,
    ).toBe(405);
    for (const path of [
      "/gateway/unknown",
      "/gateway/payments/pay_1/refunds",
      "/gateway/pay/pay%20x",
      "/gateway/pay/" + "a".repeat(65),
      "/gateway/admin/",
    ]) {
      expect((await handleGateway(deps, request("GET", path))).status).toBe(
        404,
      );
    }
  });
});

describe("createGateway (stub)", () => {
  it("finds nothing, replays nothing, and says the rest is not implemented", async () => {
    expect(gateway.getPayment("pay_1")).toBeUndefined();
    await expect(gateway.replayLastCallback()).resolves.toEqual({
      outcome: "nothing_to_replay",
    });
    expect(() => gateway.createPayment(valid, "key-1")).toThrow(
      /not implemented/,
    );
    expect(() => gateway.payWithCard("pay_1", TEST_CARDS.success)).toThrow(
      /not implemented/,
    );
  });
});

describe("html()", () => {
  it("a page with safe headers: no framing, nothing loaded from elsewhere", () => {
    const page = html(200, "<p>TEST</p>", { "X-Extra": "1" });
    expect(page).toMatchObject({
      status: 200,
      body: "<p>TEST</p>",
      contentType: "text/html",
    });
    expect(page.headers).toMatchObject({
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Extra": "1",
    });
    expect(page.headers!["Content-Security-Policy"]).toContain(
      "default-src 'none'",
    );
    expect(page.headers!["Content-Security-Policy"]).toContain(
      "frame-ancestors 'none'",
    );
  });
});
