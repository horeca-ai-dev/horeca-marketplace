/**
 * The gateway client (D11-B2b) against a fake `fetch`: what it sends, and that every unusable answer is a
 * GatewayError. The real mock gateway is used in tests/integration/place-order.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GATEWAY_TIMEOUT_MS,
  GatewayError,
  httpPaymentProvider,
  type CreatePaymentRequest,
} from "./gateway-client";

const request: CreatePaymentRequest = {
  amountCents: 5055,
  reference: "11111111-1111-4111-8111-111111111111",
  returnUrl: "http://localhost:3000/buyer/orders/x/confirmation",
  callbackUrl: "http://localhost:3000/api/payments/callback",
  description: "ORD-2026-000001",
};
const KEY = "22222222-2222-4222-8222-222222222222";
const payment = {
  id: "pay_abc",
  status: "requires_card",
  amountCents: 5055,
  currency: "EUR",
  reference: request.reference,
  description: request.description,
  hostedUrl: "http://127.0.0.1:4010/gateway/pay/pay_abc",
  returnUrl: request.returnUrl,
  createdAt: "2026-12-03T10:00:00.000Z",
  completedAt: null,
};

const answer = (status: number, body: unknown) =>
  vi.fn(async () =>
    typeof body === "string"
      ? new Response(body, { status })
      : Response.json(body, { status }),
  );

beforeEach(() => {
  vi.stubEnv("PAYMENT_GATEWAY_URL", "http://gateway.test/gateway");
  vi.stubEnv("PAYMENT_GATEWAY_API_KEY", "test-key");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("httpPaymentProvider.createPayment", () => {
  it("POSTs the request in EUR with the API key, the idempotency key and a timeout; answers the payment", async () => {
    vi.stubEnv("PAYMENT_GATEWAY_URL", "http://gateway.test/gateway");
    vi.stubEnv("PAYMENT_GATEWAY_API_KEY", "test-key");
    const fetch = answer(201, payment);
    vi.stubGlobal("fetch", fetch);

    const result = await httpPaymentProvider.createPayment(request, KEY);
    expect(result).toMatchObject({
      id: "pay_abc",
      status: "requires_card",
      hostedUrl: payment.hostedUrl,
    });

    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("http://gateway.test/gateway/payments");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer test-key",
      "Idempotency-Key": KEY,
    });
    expect(JSON.parse(String(init.body))).toEqual({
      ...request,
      currency: "EUR",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(GATEWAY_TIMEOUT_MS).toBeLessThanOrEqual(3_000);
  });

  it("no answer, a non-2xx status, no JSON or a wrong shape → GatewayError", async () => {
    const cases = [
      vi.fn(async () => {
        throw new DOMException("timed out", "TimeoutError");
      }),
      answer(409, { title: "Idempotency-Key reused" }),
      answer(500, "oops"),
      answer(201, "not json"),
      answer(201, { ...payment, currency: "USD" }),
      answer(201, { ...payment, amountCents: "5055" }),
      answer(201, { ...payment, hostedUrl: "javascript:alert(1)" }),
      answer(201, { ...payment, status: "refunded" }),
    ];
    for (const fetch of cases) {
      vi.stubGlobal("fetch", fetch);
      await expect(
        httpPaymentProvider.createPayment(request, KEY),
      ).rejects.toBeInstanceOf(GatewayError);
    }
  });
});

describe("httpPaymentProvider.getPayment (the worker, D11-B2d)", () => {
  it("GETs the payment with the API key; 404 → null; any other unusable answer → GatewayError", async () => {
    vi.stubEnv("PAYMENT_GATEWAY_URL", "http://gateway.test/gateway/");
    vi.stubEnv("PAYMENT_GATEWAY_API_KEY", "test-key");
    const fetch = answer(200, { ...payment, status: "succeeded" });
    vi.stubGlobal("fetch", fetch);
    expect(await httpPaymentProvider.getPayment("pay_abc")).toMatchObject({
      id: "pay_abc",
      status: "succeeded",
    });
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("http://gateway.test/gateway/payments/pay_abc");
    expect(init.method).toBeUndefined();
    expect(init.headers).toEqual({ Authorization: "Bearer test-key" });
    expect(init.signal).toBeInstanceOf(AbortSignal);

    vi.stubGlobal("fetch", answer(404, { title: "Not found" }));
    expect(await httpPaymentProvider.getPayment("pay_nope")).toBeNull();

    for (const fetchCase of [
      answer(401, { title: "Unauthorized" }),
      answer(503, "down"),
      answer(200, { ...payment, status: "refunded" }),
    ]) {
      vi.stubGlobal("fetch", fetchCase);
      await expect(
        httpPaymentProvider.getPayment("pay_abc"),
      ).rejects.toBeInstanceOf(GatewayError);
    }
  });

  it("reads why a payment was declined (D16-B1); a missing, null or unknown reason is null — the payment still counts", async () => {
    const declined = { ...payment, status: "declined", step: null };
    for (const code of [
      "card_declined",
      "insufficient_funds",
      "authentication_failed",
      "processing_error",
      "timeout",
    ]) {
      vi.stubGlobal("fetch", answer(200, { ...declined, failureCode: code }));
      expect(await httpPaymentProvider.getPayment("pay_abc")).toMatchObject({
        status: "declined",
        failureCode: code,
      });
    }
    for (const body of [
      declined,
      { ...declined, failureCode: null },
      { ...declined, failureCode: "stolen_card" },
      { ...declined, failureCode: 42 },
    ]) {
      vi.stubGlobal("fetch", answer(200, body));
      expect(await httpPaymentProvider.getPayment("pay_abc")).toMatchObject({
        status: "declined",
        failureCode: null,
      });
    }
  });

  it("an id is one path segment: anything else is encoded, never a path of its own", async () => {
    vi.stubEnv("PAYMENT_GATEWAY_URL", "http://gateway.test/gateway");
    const fetch = answer(404, {});
    vi.stubGlobal("fetch", fetch);
    await httpPaymentProvider.getPayment("../admin");
    const [url] = fetch.mock.calls[0] as unknown as [URL];
    expect(String(url)).toBe("http://gateway.test/gateway/payments/..%2Fadmin");
  });
});

describe("refunds (D12-B1)", () => {
  const refund = {
    id: "re_abc",
    paymentId: "pay_abc",
    status: "succeeded",
    amountCents: 3025,
    currency: "EUR",
    createdAt: "2026-12-04T10:00:00.000Z",
  };

  it("getPayment carries the gateway's refunds and its refunded total; without them: none", async () => {
    vi.stubGlobal(
      "fetch",
      answer(200, {
        ...payment,
        status: "succeeded",
        refundedCents: 3025,
        refunds: [refund],
      }),
    );
    expect(await httpPaymentProvider.getPayment("pay_abc")).toMatchObject({
      refundedCents: 3025,
      refunds: [
        {
          id: "re_abc",
          status: "succeeded",
          amountCents: 3025,
          currency: "EUR",
        },
      ],
    });
    vi.stubGlobal("fetch", answer(200, payment));
    expect(await httpPaymentProvider.getPayment("pay_abc")).toMatchObject({
      refundedCents: 0,
      refunds: [],
    });
    for (const bad of [
      { refundedCents: -1, refunds: [] },
      { refundedCents: 1, refunds: [{ ...refund, amountCents: 0 }] },
      { refundedCents: 1, refunds: [{ ...refund, id: "re abc" }] },
      { refundedCents: 1, refunds: [{ ...refund, currency: "USD" }] },
    ]) {
      vi.stubGlobal("fetch", answer(200, { ...payment, ...bad }));
      await expect(
        httpPaymentProvider.getPayment("pay_abc"),
      ).rejects.toBeInstanceOf(GatewayError);
    }
  });

  it("refundPayment POSTs the amount with the API key and the idempotency key; answers the refund", async () => {
    const fetch = answer(200, refund);
    vi.stubGlobal("fetch", fetch);
    expect(
      await httpPaymentProvider.refundPayment("pay_abc", 3025, "refund:x:0"),
    ).toMatchObject({ id: "re_abc", amountCents: 3025 });
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe(
      "http://gateway.test/gateway/payments/pay_abc/refunds",
    );
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer test-key",
      "Idempotency-Key": "refund:x:0",
    });
    expect(JSON.parse(String(init.body))).toEqual({ amountCents: 3025 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("refundPayment: a refusal (409), a 404 or a wrong shape → GatewayError (the job is tried again)", async () => {
    for (const fetchCase of [
      answer(409, { title: "Conflict", reason: "exceeds_remaining" }),
      answer(404, { title: "Not found" }),
      answer(200, { ...refund, status: "pending" }),
    ]) {
      vi.stubGlobal("fetch", fetchCase);
      await expect(
        httpPaymentProvider.refundPayment("pay_abc", 1, "k"),
      ).rejects.toBeInstanceOf(GatewayError);
    }
  });
});
