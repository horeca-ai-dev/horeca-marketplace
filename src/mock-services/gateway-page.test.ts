/**
 * The hosted card page (D10-A3): what GET and POST /gateway/pay/{id} answer for every state `getPayment` /
 * `payWithCard` know, that every value is escaped, and — on the real server with a capturing logger — that no card
 * number reaches a log line or comes back in a page.
 */
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLogger } from "@/server/logger";
import type { GatewayRequest, GatewayRouteDeps } from "./gateway";
import { handleGateway } from "./gateway";
import { CARD_FIELD } from "./gateway-page";
import { createGateway } from "./gateway-service";
import { TEST_CARDS, type CreatePaymentInput } from "./gateway-types";
import { createMockServer } from "./http";
import { createStockStore } from "./stock-store";

const BANNER = "TEST — ne unosite pravu karticu";
/** Not a test card, and nothing like a real number. */
const UNKNOWN_CARD = "0000 0000 0000 0000";

const input: CreatePaymentInput = {
  amountCents: 123456,
  currency: "EUR",
  reference: "00000000-0000-4000-8000-000000000001",
  returnUrl:
    "https://horeca.example/buyer/orders/00000000-0000-4000-8000-000000000002/payment",
  callbackUrl: "http://web:3000/api/payments/callback",
  description: "Porudžbina ORD-2026-000123",
};

/** A gateway whose callbacks are answered 200 by a stub, with everything it logs kept in `logs`. */
function setup() {
  const logs: string[] = [];
  const log = createLogger({
    level: "trace",
    destination: new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        logs.push(chunk.toString("utf8"));
        done();
      },
    }),
  });
  const fetchFn = vi.fn(async () => new Response(null, { status: 200 }));
  const gateway = createGateway({
    publicUrl: "http://127.0.0.1:4010",
    webhookSecret: "s".repeat(40),
    log,
    retryDelaysMs: [0],
    fetch: fetchFn as unknown as typeof fetch,
  });
  const deps: GatewayRouteDeps = { gateway, apiKey: "gateway-key" };
  let key = 0;
  const create = (extra: Partial<CreatePaymentInput> = {}) =>
    gateway.createPayment({ ...input, ...extra }, `key-${++key}`);
  return { deps, gateway, create, logs, log, fetchFn };
}

const get = (id: string): GatewayRequest => ({
  method: "GET",
  pathname: `/gateway/pay/${id}`,
  headers: {},
  readBody: async () => "",
});

const post = (
  id: string,
  card: string | null,
  contentType = "application/x-www-form-urlencoded",
): GatewayRequest => ({
  method: "POST",
  pathname: `/gateway/pay/${id}`,
  headers: { "content-type": contentType },
  readBody: async () =>
    card === null ? "" : new URLSearchParams({ [CARD_FIELD]: card }).toString(),
});

const text = (body: unknown) => String(body);

describe("GET /gateway/pay/{id}", () => {
  it("shows the card form with the banner, the description, the amount and the two test cards", async () => {
    const { deps, create } = setup();
    const payment = create();
    const res = await handleGateway(deps, get(payment.id));
    const page = text(res.body);

    expect([res.status, res.contentType]).toEqual([200, "text/html"]);
    expect(page).toContain(BANNER);
    expect(page).toContain("Porudžbina ORD-2026-000123");
    expect(page).toContain("1.234,56");
    expect(page).toContain(
      `<form method="post" action="/gateway/pay/${payment.id}"`,
    );
    expect(page).toContain('<label for="card">Broj kartice</label>');
    expect(page).toMatch(/<input id="card" name="cardNumber"[^>]*>/);
    expect(page).toContain('autocomplete="off"');
    expect(page).toContain("4242 4242 4242 4242");
    expect(page).toContain("4000 0000 0000 0002");
    expect(page).not.toMatch(/<input[^>]*aria-invalid/);
    // No script, no external asset.
    expect(page).not.toMatch(/<script|<link|<img|src=|url\(/i);
  });

  it("an unknown id is a 404 page with the banner", async () => {
    const { deps } = setup();
    const res = await handleGateway(deps, get("pay_unknown"));
    expect(res.status).toBe(404);
    expect(text(res.body)).toContain(BANNER);
    expect(text(res.body)).toContain("Plaćanje nije pronađeno");
    expect(text(res.body)).not.toContain("<form");
  });

  it.each([
    ["success", "succeeded", "Kartica je prihvaćena."],
    ["declined", "declined", "Kartica je odbijena."],
  ] as const)(
    "a payment completed before (%s) shows no form, only what happened and the way back",
    async (card, status, sentence) => {
      const { deps, gateway, create, fetchFn } = setup();
      const payment = create();
      gateway.payWithCard(payment.id, TEST_CARDS[card]);

      const res = await handleGateway(deps, get(payment.id));
      const page = text(res.body);
      expect(res.status).toBe(200);
      expect(page).toContain(BANNER);
      expect(page).toContain(sentence);
      expect(page).not.toContain("<form");
      expect(page).toContain(
        `href="${input.returnUrl}?payment=${payment.id}&amp;status=${status}"`,
      );
      // Looking the link up changed nothing: still one event, the same status.
      await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
      expect(gateway.getPayment(payment.id)?.status).toBe(status);
    },
  );

  it("escapes every value it writes into the page", async () => {
    const { deps, gateway, create } = setup();
    const payment = create({
      description: `<script>alert(1)</script> "x" 'y' & <b>`,
      returnUrl: `https://horeca.example/back?a="><script>alert(2)</script>`,
    });
    const form = text((await handleGateway(deps, get(payment.id))).body);
    expect(form).not.toContain("<script");
    expect(form).not.toContain("<b>");
    expect(form).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &#39;y&#39; &amp; &lt;b&gt;",
    );

    gateway.payWithCard(payment.id, TEST_CARDS.success);
    const done = text((await handleGateway(deps, get(payment.id))).body);
    expect(done).not.toContain("<script");
    expect(done).not.toMatch(/href="[^"]*"[^>]*>[^<]*<script/);
  });

  it("allows its one stylesheet by hash — no 'unsafe-inline', no script source — and keeps html()'s headers", async () => {
    const { deps, create } = setup();
    const res = await handleGateway(deps, get(create().id));
    const csp = res.headers?.["Content-Security-Policy"] ?? "";
    expect(csp).toMatch(
      /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/]+=*'; frame-ancestors 'none'; base-uri 'none'$/,
    );
    expect(csp).not.toContain("unsafe-inline");
    expect(res.headers).toMatchObject({
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    expect(text(res.body)).not.toMatch(/ style="/);
  });
});

describe("POST /gateway/pay/{id}", () => {
  it.each([
    ["success", "succeeded"],
    ["declined", "declined"],
  ] as const)(
    "the %s test card completes the payment and redirects (303) to the return URL",
    async (card, status) => {
      const { deps, gateway, create } = setup();
      const payment = create();
      const res = await handleGateway(deps, post(payment.id, TEST_CARDS[card]));
      expect(res.status).toBe(303);
      expect(res.headers?.Location).toBe(
        `${input.returnUrl}?payment=${payment.id}&status=${status}`,
      );
      expect(res.body).toBe("");
      expect(gateway.getPayment(payment.id)?.status).toBe(status);
    },
  );

  it("a double submit answers the same redirect and sends no second event — whatever the second number is", async () => {
    const { deps, gateway, create, fetchFn } = setup();
    const payment = create();
    const first = await handleGateway(
      deps,
      post(payment.id, TEST_CARDS.declined),
    );
    for (const card of [TEST_CARDS.declined, TEST_CARDS.success, ""]) {
      const again = await handleGateway(deps, post(payment.id, card));
      expect([again.status, again.headers?.Location]).toEqual([
        303,
        first.headers?.Location,
      ]);
    }
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    expect(gateway.getPayment(payment.id)?.status).toBe("declined");
  });

  it("an unknown number shows the form again (422) with the error tied to the field — and not the number", async () => {
    const { deps, gateway, create } = setup();
    const payment = create();
    const res = await handleGateway(deps, post(payment.id, UNKNOWN_CARD));
    const page = text(res.body);

    expect(res.status).toBe(422);
    expect(page).toContain(BANNER);
    expect(page).toContain("<title>Greška: Plaćanje karticom</title>");
    expect(page).toContain(
      '<p id="card-error" class="error" role="alert">Ovaj broj nije test kartica.',
    );
    expect(page).toMatch(
      /<input id="card"[^>]*autofocus[^>]*aria-describedby="card-error card-hint"[^>]*aria-invalid="true">/,
    );
    expect(page).not.toContain(UNKNOWN_CARD);
    expect(page).not.toContain(UNKNOWN_CARD.replace(/ /g, ""));
    expect(page).not.toMatch(/<input[^>]*value=/);
    expect(gateway.getPayment(payment.id)?.status).toBe("requires_card");
  });

  it.each([[""], ["   "], [null]])(
    "an empty number (%j) asks for one (422)",
    async (card) => {
      const { deps, gateway, create } = setup();
      const payment = create();
      const res = await handleGateway(deps, post(payment.id, card));
      expect(res.status).toBe(422);
      expect(text(res.body)).toContain("Unesite broj kartice.");
      expect(gateway.getPayment(payment.id)?.status).toBe("requires_card");
    },
  );

  it("an unknown id is a 404 page", async () => {
    const { deps } = setup();
    const res = await handleGateway(
      deps,
      post("pay_unknown", TEST_CARDS.success),
    );
    expect(res.status).toBe(404);
    expect(text(res.body)).toContain("Plaćanje nije pronađeno");
  });

  it("anything but a form submission is refused (415) without completing the payment", async () => {
    const { deps, gateway, create } = setup();
    const payment = create();
    for (const type of ["application/json", "text/plain", ""]) {
      const res = await handleGateway(
        deps,
        post(payment.id, TEST_CARDS.success, type),
      );
      expect(res.status).toBe(415);
      expect(text(res.body)).toContain(BANNER);
    }
    expect(gateway.getPayment(payment.id)?.status).toBe("requires_card");
  });
});

describe("on the real server: no card number in any log line", () => {
  const { deps, create, logs, log } = setup();
  const server = createMockServer({
    supplierApiKey: "supplier-key",
    behaviour: {},
    store: createStockStore({ seed: {}, defaultQty: 1, behaviour: {} }),
    log,
    gateway: deps,
  });
  let base = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const submit = (id: string, card: string, query = "") =>
    fetch(`${base}/gateway/pay/${id}${query}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ [CARD_FIELD]: card }),
      redirect: "manual",
    });

  it("success, declined, an unknown number and a number put into the query string leave no trace", async () => {
    const paid = create();
    const declined = create();
    const open = create();

    expect((await fetch(`${base}/gateway/pay/${paid.id}`)).status).toBe(200);
    const ok = await submit(paid.id, "4242 4242 4242 4242");
    expect([ok.status, ok.headers.get("location")]).toEqual([
      303,
      `${input.returnUrl}?payment=${paid.id}&status=succeeded`,
    ]);
    expect((await submit(declined.id, "4000-0000-0000-0002")).status).toBe(303);
    expect((await submit(open.id, UNKNOWN_CARD)).status).toBe(422);
    // A number in the URL is not how the form sends it — but it must not be logged either.
    const viaQuery = await fetch(
      `${base}/gateway/pay/${open.id}?${CARD_FIELD}=${TEST_CARDS.success}`,
    );
    expect(viaQuery.status).toBe(200);
    expect((await submit("pay_unknown", TEST_CARDS.success)).status).toBe(404);

    const written = logs.join("");
    // The requests and the completions were logged …
    expect(written).toContain(`"path":"/gateway/pay/${paid.id}"`);
    expect(written).toContain("payment completed");
    // … without any number, in any spelling, and without the field's name.
    for (const card of [
      TEST_CARDS.success,
      TEST_CARDS.declined,
      UNKNOWN_CARD,
    ]) {
      const digits = card.replace(/\D/g, "");
      const spaced = digits.replace(/(.{4})(?=.)/g, "$1 ");
      for (const spelling of [
        digits,
        spaced,
        spaced.replace(/ /g, "-"),
        spaced.replace(/ /g, "+"),
        spaced.replace(/ /g, "%20"),
      ]) {
        expect(written).not.toContain(spelling);
      }
    }
    expect(written).not.toContain(CARD_FIELD);
  });
});
