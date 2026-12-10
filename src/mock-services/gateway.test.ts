/** The gateway contract: input schema, route table, html(). The behaviour is tested in gateway-service / gateway-api tests. */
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
import {
  createPaymentSchema,
  createRefundSchema,
  TEST_CARDS,
} from "./gateway-types";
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
  returnUrl: "https://horeca.example/kupac/porudzbine/1/placanje",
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

  it("a refund takes only a positive integer amount (D12-B1)", () => {
    expect(createRefundSchema.parse({ amountCents: 1 })).toEqual({
      amountCents: 1,
    });
    for (const bad of [
      {},
      { amountCents: 0 },
      { amountCents: 1.5 },
      { amountCents: "1" },
      { amountCents: 1, currency: "EUR" },
    ]) {
      expect(createRefundSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("the documented test cards: the two of D10 unchanged, the four of D15-A2", () => {
    expect(TEST_CARDS).toEqual({
      success: "4242424242424242",
      declined: "4000000000000002",
      threeDSecure: "4000000000003220",
      insufficientFunds: "4000000000009995",
      processingError: "4000000000000119",
      timeout: "4000000000000044",
    });
    expect(new Set(Object.values(TEST_CARDS)).size).toBe(6);
  });
});

describe("gateway routes", () => {
  it("without a gateway everything under /gateway/ is 404, as before", async () => {
    for (const path of ["/gateway", "/gateway/payments", "/gateway/admin"]) {
      expect(
        (await handleGateway(undefined, request("GET", path))).status,
      ).toBe(404);
    }
  });

  it("every route has its handler (the hosted page: gateway-page.ts, D10-A3)", async () => {
    expect(GATEWAY_ROUTES.map((r) => [r.task, r.handle !== undefined])).toEqual(
      [
        ["D10-B3b", true],
        ["D10-B3b", true],
        ["D12-B1", true],
        ["D10-A3", true],
        ["D10-B3b", true],
        ["D10-B3b", true],
      ],
    );
    // A handled route answers on its own terms — here: no key, 401.
    expect(
      (await handleGateway(deps, request("GET", "/gateway/payments/pay_1")))
        .status,
    ).toBe(401);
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
      "/gateway/payments/pay_1/refunds/re_1",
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
