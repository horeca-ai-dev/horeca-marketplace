/**
 * The gateway client (D11-B2b) against a fake `fetch`: what it sends, and that every unusable answer is a
 * GatewayError. The real mock gateway is used in tests/integration/place-order.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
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
