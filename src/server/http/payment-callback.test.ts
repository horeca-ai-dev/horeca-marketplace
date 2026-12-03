/**
 * The payment callback's refusals (D11-B2c), without a database: each of them answers BEFORE the transaction, so the
 * injected `withTx` fails the test if it is ever called. The enqueue itself is tested against Postgres in
 * tests/integration/payment-callback.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { signatureHeader } from "@/mock-services/gateway-service";
import { handlePaymentCallback, MAX_CALLBACK_BYTES } from "./payment-callback";

const SECRET = "s".repeat(32);
const NOW = 1_796_000_000;
const event = {
  id: "evt_abc",
  type: "payment.succeeded",
  created: "2026-12-03T10:00:00.000Z",
  data: {
    paymentId: "pay_abc",
    reference: "11111111-1111-4111-8111-111111111111",
    status: "succeeded",
    amountCents: 2420,
    currency: "EUR",
  },
};

const post = (body: string, header: string | null) =>
  new Request("http://localhost/api/payments/callback", {
    method: "POST",
    headers: header ? { "Gateway-Signature": header } : {},
    body,
  });
const neverTx = vi.fn(() => {
  throw new Error("must not open a transaction");
});
const deps = { secret: SECRET, now: () => NOW, withTx: neverTx };
const codeOf = async (response: Response) => [
  response.status,
  ((await response.json()) as { code: string }).code,
];

describe("handlePaymentCallback: refused before anything is enqueued", () => {
  it("no signature, a forged one, one for another body, an old one → 401", async () => {
    const body = JSON.stringify(event);
    const cases = [
      post(body, null),
      post(body, `t=${NOW},v1=${"0".repeat(64)}`),
      post(body, signatureHeader("x".repeat(32), NOW, body)),
      post(body.replace("2420", "1"), signatureHeader(SECRET, NOW, body)),
      post(body, signatureHeader(SECRET, NOW - 301, body)),
    ];
    for (const request of cases) {
      expect(await codeOf(await handlePaymentCallback(request, deps))).toEqual([
        401,
        "BAD_SIGNATURE",
      ]);
    }
    expect(neverTx).not.toHaveBeenCalled();
  });

  it("signed, but not JSON or without the ids (or with ids of the wrong shape) → 400", async () => {
    for (const body of [
      "not json",
      "null",
      JSON.stringify({ ...event, id: undefined }),
      JSON.stringify({ ...event, data: {} }),
      JSON.stringify({ ...event, id: "evt_abc'; drop table x" }),
      JSON.stringify({ ...event, data: { paymentId: "p".repeat(65) } }),
    ]) {
      const response = await handlePaymentCallback(
        post(body, signatureHeader(SECRET, NOW, body)),
        deps,
      );
      expect(await codeOf(response)).toEqual([400, "BAD_EVENT"]);
    }
    expect(neverTx).not.toHaveBeenCalled();
  });

  it("a body over 64 KB → 413, without checking anything else", async () => {
    const body = "x".repeat(MAX_CALLBACK_BYTES + 1);
    const response = await handlePaymentCallback(
      post(body, signatureHeader(SECRET, NOW, body)),
      deps,
    );
    expect(await codeOf(response)).toEqual([413, "PAYLOAD_TOO_LARGE"]);
    expect(neverTx).not.toHaveBeenCalled();
  });

  it("the job cannot be enqueued → 500, so the gateway sends the event again", async () => {
    const body = JSON.stringify(event);
    const failing = vi.fn(async () => {
      throw new Error("database down");
    });
    const response = await handlePaymentCallback(
      post(body, signatureHeader(SECRET, NOW, body)),
      { ...deps, withTx: failing },
    );
    expect(await codeOf(response)).toEqual([500, "INTERNAL"]);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
