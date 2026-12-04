/**
 * The mock gateway's behaviour (D10-B3b) with an injected `fetch`: payments, test cards, idempotency, the signed
 * callback and its retries, the replay, refunds (D12-B1) — and that no card number ever reaches a log or an event.
 */
import { createHmac } from "node:crypto";
import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/server/logger";
import {
  createGateway,
  DEFAULT_RETRY_DELAYS_MS,
  IdempotencyConflict,
  signatureHeader,
  type GatewayOptions,
} from "./gateway-service";
import {
  TEST_CARDS,
  type CreatePaymentInput,
  type GatewayEvent,
} from "./gateway-types";

const SECRET = "s".repeat(40);
const input: CreatePaymentInput = {
  amountCents: 5055,
  currency: "EUR",
  reference: "our-payment-1",
  returnUrl: "https://horeca.example/buyer/orders/1/payment?from=checkout",
  callbackUrl: "http://web:3000/api/payments/callback",
  description: "Porudžbina ORD-2026-000123",
};

type Sent = { url: string; signature: string; body: string };

/** A gateway whose callbacks go to `answers` in turn (a status, or "throw" for a network error). */
function setup(
  answers: (number | "throw")[] = [200],
  extra: Partial<GatewayOptions> = {},
) {
  const sent: Sent[] = [];
  const logs: string[] = [];
  let call = 0;
  const fetchFn = vi.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      const headers = init!.headers as Record<string, string>;
      sent.push({
        url: String(url),
        signature: headers["Gateway-Signature"]!,
        body: init!.body as string,
      });
      const answer = answers[Math.min(call++, answers.length - 1)]!;
      if (answer === "throw") throw new TypeError("fetch failed");
      return new Response(null, { status: answer });
    },
  );
  const gateway = createGateway({
    publicUrl: "https://horeca.example/",
    webhookSecret: SECRET,
    log: createLogger({
      level: "debug",
      destination: new Writable({
        write(chunk: Buffer, _encoding, done) {
          logs.push(chunk.toString());
          done();
        },
      }),
    }),
    retryDelaysMs: [0, 0, 0],
    fetch: fetchFn as unknown as typeof fetch,
    ...extra,
  });
  return { gateway, sent, logs, fetchFn };
}

/** Recomputes the signature the way our platform's callback route will (D11-B2). */
function verify(sent: Sent): { t: number; valid: boolean } {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent.signature);
  if (!match) return { t: 0, valid: false };
  const expected = createHmac("sha256", SECRET)
    .update(`${match[1]}.${sent.body}`)
    .digest("hex");
  return { t: Number(match[1]), valid: expected === match[2] };
}

describe("payments", () => {
  it("a new payment waits for the card; its hosted page is on the public URL", () => {
    const { gateway } = setup();
    const payment = gateway.createPayment(input, "key-1");
    expect(payment).toMatchObject({
      status: "requires_card",
      amountCents: 5055,
      currency: "EUR",
      reference: "our-payment-1",
      description: input.description,
      returnUrl: input.returnUrl,
      completedAt: null,
      refundedCents: 0,
      refunds: [],
    });
    expect(payment.id).toMatch(/^pay_[A-Za-z0-9_-]{24}$/);
    expect(payment.hostedUrl).toBe(
      `https://horeca.example/gateway/pay/${payment.id}`,
    );
    expect(gateway.getPayment(payment.id)).toEqual(payment);
    expect(gateway.getPayment("pay_unknown")).toBeUndefined();
  });

  it("the same Idempotency-Key gives the same payment; with a different request it is a conflict", () => {
    const { gateway } = setup();
    const first = gateway.createPayment(input, "key-1");
    expect(gateway.createPayment({ ...input }, "key-1").id).toBe(first.id);
    expect(() =>
      gateway.createPayment({ ...input, amountCents: 9999 }, "key-1"),
    ).toThrow(IdempotencyConflict);
    expect(gateway.createPayment(input, "key-2").id).not.toBe(first.id);
  });
});

describe("payWithCard", () => {
  it("the success card (spaces allowed) completes the payment and redirects back with its id and status", () => {
    const { gateway } = setup();
    const { id } = gateway.createPayment(input, "k");
    const result = gateway.payWithCard(id, "4242 4242 4242 4242");
    expect(result).toMatchObject({ outcome: "completed", status: "succeeded" });
    const redirect = new URL((result as { redirectUrl: string }).redirectUrl);
    expect(redirect.origin + redirect.pathname).toBe(
      "https://horeca.example/buyer/orders/1/payment",
    );
    expect(Object.fromEntries(redirect.searchParams)).toEqual({
      from: "checkout",
      payment: id,
      status: "succeeded",
    });
    expect(gateway.getPayment(id)).toMatchObject({
      status: "succeeded",
      completedAt: expect.any(String),
    });
  });

  it("the declined card completes it as declined; an unknown number changes nothing", () => {
    const { gateway } = setup();
    const { id } = gateway.createPayment(input, "k");
    expect(gateway.payWithCard(id, "4111 1111 1111 1111")).toEqual({
      outcome: "invalid_card",
    });
    expect(gateway.getPayment(id)!.status).toBe("requires_card");
    expect(gateway.payWithCard(id, TEST_CARDS.declined)).toMatchObject({
      outcome: "completed",
      status: "declined",
    });
    expect(gateway.payWithCard("pay_unknown", TEST_CARDS.success)).toEqual({
      outcome: "not_found",
    });
  });

  it("a completed payment stays as it is: a second card gives the same answer and sends no second event", async () => {
    const { gateway, fetchFn } = setup();
    const { id } = gateway.createPayment(input, "k");
    const first = gateway.payWithCard(id, TEST_CARDS.success);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    expect(gateway.payWithCard(id, TEST_CARDS.declined)).toEqual(first);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("the signed callback", () => {
  it("one event per completed payment, to its callbackUrl, signed over the raw body", async () => {
    const { gateway, sent } = setup();
    const { id } = gateway.createPayment(input, "k");
    gateway.payWithCard(id, TEST_CARDS.success);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.url).toBe(input.callbackUrl);
    expect(verify(sent[0]!).valid).toBe(true);
    const event = JSON.parse(sent[0]!.body) as GatewayEvent;
    expect(event).toEqual({
      id: expect.stringMatching(/^evt_[A-Za-z0-9_-]{24}$/),
      type: "payment.succeeded",
      created: expect.any(String),
      data: {
        paymentId: id,
        reference: "our-payment-1",
        status: "succeeded",
        amountCents: 5055,
        currency: "EUR",
      },
    });
    // A signature for another body (or another secret) does not match.
    expect(
      verify({ ...sent[0]!, body: sent[0]!.body.replace("5055", "1") }).valid,
    ).toBe(false);
    expect(signatureHeader("other".repeat(8), 1, sent[0]!.body)).not.toBe(
      signatureHeader(SECRET, 1, sent[0]!.body),
    );
  });

  it("a declined payment sends payment.failed", async () => {
    const { gateway, sent } = setup();
    const { id } = gateway.createPayment(input, "k");
    gateway.payWithCard(id, TEST_CARDS.declined);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(JSON.parse(sent[0]!.body)).toMatchObject({
      type: "payment.failed",
      data: { status: "declined" },
    });
  });

  it("retries a non-2xx answer and a network error with the same event id until delivered", async () => {
    const { gateway, sent, logs } = setup([500, "throw", 204]);
    const { id } = gateway.createPayment(input, "k");
    gateway.payWithCard(id, TEST_CARDS.success);
    await vi.waitFor(() =>
      expect(logs.some((l) => l.includes("callback delivered"))).toBe(true),
    );
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((s) => JSON.parse(s.body).id)).size).toBe(1);
    expect(sent.every((s) => verify(s).valid)).toBe(true);
  });

  it("gives up after the last attempt (and says so in the log)", async () => {
    const { gateway, sent, logs } = setup([503]);
    const { id } = gateway.createPayment(input, "k");
    gateway.payWithCard(id, TEST_CARDS.success);
    await vi.waitFor(() =>
      expect(logs.some((l) => l.includes("gave up"))).toBe(true),
    );
    expect(sent).toHaveLength(3);
  });

  it("the default schedule is three attempts: now, after 5 s, after 30 s", () => {
    expect(DEFAULT_RETRY_DELAYS_MS).toEqual([0, 5_000, 30_000]);
  });
});

/** A payment paid with the success card, its payment event already sent (so `sent` holds only refund events after). */
async function paid(answers: (number | "throw")[] = [200]) {
  const ctx = setup(answers);
  const { id } = ctx.gateway.createPayment(input, "k");
  ctx.gateway.payWithCard(id, TEST_CARDS.success);
  await vi.waitFor(() => expect(ctx.sent).toHaveLength(1));
  ctx.sent.length = 0;
  return { ...ctx, id };
}

describe("refundPayment", () => {
  it("refunds a succeeded payment in parts, up to its amount; the payment stays succeeded and lists its refunds", async () => {
    const { gateway, id } = await paid();
    const first = gateway.refundPayment(id, { amountCents: 2000 }, "r1");
    expect(first).toEqual({
      outcome: "refunded",
      refund: {
        id: expect.stringMatching(/^re_[A-Za-z0-9_-]{24}$/),
        paymentId: id,
        status: "succeeded",
        amountCents: 2000,
        currency: "EUR",
        createdAt: expect.any(String),
      },
    });
    // 5055 - 2000 = 3055 left: one cent more is refused, exactly the rest is accepted.
    expect(gateway.refundPayment(id, { amountCents: 3056 }, "r2")).toEqual({
      outcome: "not_refundable",
      reason: "exceeds_remaining",
    });
    const second = gateway.refundPayment(id, { amountCents: 3055 }, "r3");
    expect(second.outcome).toBe("refunded");
    expect(gateway.refundPayment(id, { amountCents: 1 }, "r4")).toEqual({
      outcome: "not_refundable",
      reason: "exceeds_remaining",
    });
    const payment = gateway.getPayment(id)!;
    expect(payment.status).toBe("succeeded");
    expect(payment.refundedCents).toBe(5055);
    expect(payment.refunds.map((r) => r.amountCents)).toEqual([2000, 3055]);
    expect(payment.refunds[0]).toEqual((first as { refund: unknown }).refund);
  });

  it("only a succeeded payment: waiting for the card or declined is not_paid, an unknown id not_found", () => {
    const { gateway } = setup();
    const waiting = gateway.createPayment(input, "a");
    const declined = gateway.createPayment({ ...input, reference: "x" }, "b");
    gateway.payWithCard(declined.id, TEST_CARDS.declined);
    for (const id of [waiting.id, declined.id]) {
      expect(gateway.refundPayment(id, { amountCents: 1 }, "r")).toEqual({
        outcome: "not_refundable",
        reason: "not_paid",
      });
      expect(gateway.getPayment(id)!.refunds).toEqual([]);
    }
    expect(
      gateway.refundPayment("pay_unknown", { amountCents: 1 }, "r"),
    ).toEqual({ outcome: "not_found" });
  });

  it("the same Idempotency-Key gives the same refund and no second event; another amount is a conflict; keys are per payment", async () => {
    const { gateway, id, sent } = await paid();
    const first = gateway.refundPayment(id, { amountCents: 100 }, "r1");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(gateway.refundPayment(id, { amountCents: 100 }, "r1")).toEqual(
      first,
    );
    expect(() => gateway.refundPayment(id, { amountCents: 200 }, "r1")).toThrow(
      IdempotencyConflict,
    );
    expect(gateway.getPayment(id)!.refundedCents).toBe(100);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toHaveLength(1);

    // The same key on ANOTHER payment is a new refund of that payment.
    const other = gateway.createPayment({ ...input, reference: "p2" }, "k2");
    gateway.payWithCard(other.id, TEST_CARDS.success);
    const again = gateway.refundPayment(other.id, { amountCents: 100 }, "r1");
    expect(again.outcome).toBe("refunded");
    expect((again as { refund: { id: string } }).refund.id).not.toBe(
      (first as { refund: { id: string } }).refund.id,
    );
  });

  it("each refund sends a signed refund.succeeded with THIS refund's amount, retried like a payment event", async () => {
    const { gateway, id, sent, logs } = await paid([200, 500, 204]);
    const { refund } = gateway.refundPayment(id, { amountCents: 700 }, "r") as {
      refund: { id: string };
    };
    await vi.waitFor(() =>
      expect(logs.filter((l) => l.includes("callback delivered"))).toHaveLength(
        2,
      ),
    );
    expect(sent).toHaveLength(2); // 500, then 204
    expect(sent.every((s) => s.url === input.callbackUrl)).toBe(true);
    expect(sent.every((s) => verify(s).valid)).toBe(true);
    expect(sent[0]!.body).toBe(sent[1]!.body);
    expect(JSON.parse(sent[0]!.body) as GatewayEvent).toEqual({
      id: expect.stringMatching(/^evt_[A-Za-z0-9_-]{24}$/),
      type: "refund.succeeded",
      created: expect.any(String),
      data: {
        paymentId: id,
        refundId: refund.id,
        reference: "our-payment-1",
        status: "succeeded",
        amountCents: 700,
        currency: "EUR",
      },
    });
  });

  it("the admin replay sends the last refund event again", async () => {
    const { gateway, id, sent } = await paid();
    gateway.refundPayment(id, { amountCents: 5 }, "r");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const replay = await gateway.replayLastCallback();
    expect(replay).toEqual({
      outcome: "replayed",
      eventId: JSON.parse(sent[0]!.body).id,
      delivered: true,
    });
    expect(sent[1]!.body).toBe(sent[0]!.body);
  });
});

describe("replayLastCallback", () => {
  it("nothing to replay before any payment is completed", async () => {
    const { gateway } = setup();
    gateway.createPayment(input, "k");
    await expect(gateway.replayLastCallback()).resolves.toEqual({
      outcome: "nothing_to_replay",
    });
  });

  it("sends the LAST event again: the same id, a new signature with the current time", async () => {
    let clock = 1_800_000_000_000;
    const { gateway, sent } = setup([200, 200, 500], { now: () => clock });
    const a = gateway.createPayment(input, "a");
    const b = gateway.createPayment(
      { ...input, reference: "our-payment-2" },
      "b",
    );
    gateway.payWithCard(a.id, TEST_CARDS.success);
    gateway.payWithCard(b.id, TEST_CARDS.declined);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    const last = sent.find((s) => JSON.parse(s.body).data.paymentId === b.id)!;

    clock += 60_000;
    const replay = await gateway.replayLastCallback();
    expect(sent).toHaveLength(3);
    expect(replay).toEqual({
      outcome: "replayed",
      eventId: JSON.parse(last.body).id,
      delivered: false, // the receiver answered 500 this time
    });
    expect(sent[2]!.body).toBe(last.body);
    expect(verify(sent[2]!)).toEqual({ t: verify(last).t + 60, valid: true });
  });
});

describe("card numbers", () => {
  it("are never logged nor put into an event — whatever happens", async () => {
    const { gateway, sent, logs } = setup([500, 200]);
    const { id } = gateway.createPayment(input, "k");
    gateway.payWithCard(id, "4111-1111-1111-1111");
    gateway.payWithCard(id, "4242 4242 4242 4242");
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    await gateway.replayLastCallback();
    const everything = [...logs, ...sent.map((s) => s.body)].join("\n");
    // Whole numbers in any spelling (a short piece like "4242" can occur by chance in a log's epoch time).
    for (const card of [
      "4242424242424242",
      "4242 4242",
      "4111111111111111",
      "4111-1111",
    ]) {
      expect(everything).not.toContain(card);
    }
  });
});
