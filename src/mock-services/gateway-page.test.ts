/**
 * The hosted card page (D10-A3): what GET and POST /gateway/pay/{id} answer for every state `getPayment` /
 * `payWithCard` know, that every value is escaped, and — on the real server with a capturing logger — that no card
 * number reaches a log line or comes back in a page.
 */
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLogger } from "@/server/logger";
import type { GatewayRequest, GatewayRouteDeps } from "./gateway";
import { handleGateway } from "./gateway";
import {
  CARD_FIELD,
  CHALLENGE_FIELD,
  MERCHANT_NAME,
  PROCESSING_REFRESH_SECONDS,
  PROVIDER_NAME,
} from "./gateway-page";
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
    "https://horeca.example/kupac/porudzbine/00000000-0000-4000-8000-000000000002/placanje",
  callbackUrl: "http://web:3000/api/payments/callback",
  description: "Porudžbina ORD-2026-000123",
};

/** A gateway whose callbacks are answered 200 by a stub, with everything it logs kept in `logs`. */
function setup(processingTimeoutMs?: number) {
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
    processingTimeoutMs,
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

/** The 3-D Secure challenge's submit: the pressed button's value. */
const choose = (id: string, decision: string): GatewayRequest => ({
  method: "POST",
  pathname: `/gateway/pay/${id}`,
  headers: { "content-type": "application/x-www-form-urlencoded" },
  readBody: async () =>
    new URLSearchParams({ [CHALLENGE_FIELD]: decision }).toString(),
});

const text = (body: unknown) => String(body);

describe("GET /gateway/pay/{id}", () => {
  it("shows the card form with the banner, the provider, the summary, the four fields and the test cards", async () => {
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
    // D17-A3: the fictional provider's own page, with who is paid and the way back that changes nothing.
    expect(page).toContain(PROVIDER_NAME);
    expect(page).toContain(`<dt>Trgovac</dt><dd>${MERCHANT_NAME}</dd>`);
    expect(page).toContain(
      `<a class="back" href="${input.returnUrl}"><span aria-hidden="true">← </span>Nazad na prodavnicu</a>`,
    );
    expect(page).toMatch(
      /<button type="submit" id="pay-submit">Platite 1\.234,56\s€<\/button>/,
    );
    // The six test cards in a panel that opens without a script, each with what it does and its fill button —
    // hidden until the script shows it, and never named "Broj kartice" (the E2E tests look the field up by label).
    expect(page).toContain("<details><summary>Test kartice</summary>");
    for (const [card, what] of [
      ["4242 4242 4242 4242", "plaćanje uspijeva"],
      ["4000 0000 0000 0002", "kartica se odbija"],
      ["4000 0000 0000 3220", "traži potvrdu banke (3-D Secure)"],
      ["4000 0000 0000 9995", "nema dovoljno sredstava"],
      ["4000 0000 0000 0119", "greška u obradi"],
      ["4000 0000 0000 0044", "banka ne odgovara na vrijeme"],
    ] as const)
      expect(page).toContain(
        `<li><span><code>${card}</code>${what}</span><button type="button" class="fill" data-fill="${card.replace(/ /g, "")}" aria-label="Popunite karticu ${card}" hidden>Popunite</button></li>`,
      );
    expect(page).not.toMatch(/aria-label="[^"]*broj kartice/i);
    expect(page).not.toContain("http-equiv");
    expect(page).not.toMatch(/<input[^>]*aria-invalid/);
    // One inline script and nothing external.
    expect(page.match(/<script/g)).toHaveLength(1);
    expect(page).not.toMatch(/<link|<img|src=|url\(|<script[^>]+>/i);
  });

  it("one label per field; only the card number is sent; no saved real card is invited", async () => {
    const { deps, create } = setup();
    const page = text((await handleGateway(deps, get(create().id))).body);
    const inputs = page.match(/<input[^>]*>/g) ?? [];
    const field = (id: string) => {
      const found = inputs.filter((tag) => tag.includes(` id="${id}"`));
      expect(found).toHaveLength(1);
      expect(page.split(`<label for="${id}">`)).toHaveLength(2);
      return found[0]!;
    };

    expect(inputs).toHaveLength(4);
    expect(page).toContain(
      '<label for="name">Ime i prezime na kartici</label>',
    );
    expect(page).toContain('<label for="exp">Važi do (MM/GG)</label>');
    expect(page).toContain('<label for="cvc">CVC</label>');
    expect(field("name")).toContain('autocomplete="cc-name"');
    expect(field("card")).toContain('autocomplete="off"');
    expect(field("exp")).toContain('autocomplete="cc-exp"');
    expect(field("cvc")).toContain('autocomplete="off"');
    expect(field("cvc")).toContain('aria-describedby="cvc-hint"');
    expect(page).toContain(
      '<p id="cvc-hint" class="hint">3 cifre na poleđini kartice</p>',
    );
    // A numeric keyboard on a phone for the three fields of digits.
    for (const id of ["card", "exp", "cvc"])
      expect(field(id)).toContain('inputmode="numeric"');
    // Name, expiry and CVC have no `name`: the browser does not send them at all.
    expect(inputs.filter((tag) => / name="/.test(tag))).toEqual([
      field("card"),
    ]);
    for (const tag of inputs) expect(tag).not.toMatch(/ value=| type="hidden"/);
    // An error box per field, empty and hidden until there is something to say.
    for (const id of ["name", "card", "exp", "cvc"])
      expect(page).toContain(
        `<p id="${id}-error" class="error" role="alert" hidden></p>`,
      );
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
    // The page's own script is the only one (it carries no attribute and nothing of the payment).
    expect(form.match(/<script/g)).toHaveLength(1);
    expect(form).not.toContain("<script>alert");
    expect(form).not.toContain("<b>");
    // The return URL is the href of „Nazad na prodavnicu": escaped there too.
    expect(form).toContain(
      'href="https://horeca.example/back?a=&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;"',
    );
    expect(form).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt; &quot;x&quot; &#39;y&#39; &amp; &lt;b&gt;",
    );

    gateway.payWithCard(payment.id, TEST_CARDS.success);
    const done = text((await handleGateway(deps, get(payment.id))).body);
    expect(done).not.toContain("<script");
    expect(done).not.toMatch(/href="[^"]*"[^>]*>[^<]*<script/);
  });

  it("allows its one stylesheet and its one script by hash — no 'unsafe-inline', no source — and keeps html()'s headers", async () => {
    const { deps, create } = setup();
    const res = await handleGateway(deps, get(create().id));
    const page = text(res.body);
    const csp = res.headers?.["Content-Security-Policy"] ?? "";
    expect(csp).toMatch(
      /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/]+=*'; script-src 'sha256-[A-Za-z0-9+/]+=*'; frame-ancestors 'none'; base-uri 'none'$/,
    );
    expect(csp).not.toContain("unsafe-inline");
    // The hashes are those of what the page really carries — a browser would refuse anything else.
    const hashOf = (source: string) =>
      createHash("sha256").update(source).digest("base64");
    const style = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? "";
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
    expect(csp).toContain(`style-src 'sha256-${hashOf(style)}'`);
    expect(csp).toContain(`script-src 'sha256-${hashOf(script)}'`);
    // The same script for every payment: nothing of a payment is in it.
    const other = text((await handleGateway(deps, get(create().id))).body);
    expect(/<script>([\s\S]*?)<\/script>/.exec(other)?.[1]).toBe(script);
    expect(res.headers).toMatchObject({
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    expect(text(res.body)).not.toMatch(/ style="/);
  });

  it("every page but the card form allows no script at all", async () => {
    const { deps, gateway, create } = setup();
    const done = create();
    gateway.payWithCard(done.id, TEST_CARDS.success);
    for (const id of ["pay_unknown", done.id]) {
      const res = await handleGateway(deps, get(id));
      expect(res.headers?.["Content-Security-Policy"]).toMatch(
        /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/]+=*'; frame-ancestors 'none'; base-uri 'none'$/,
      );
      expect(text(res.body)).not.toContain("<script");
      expect(text(res.body)).toContain(PROVIDER_NAME);
    }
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
    // The numbers that do work are in front of the buyer now.
    expect(page).toContain("<details open><summary>Test kartice</summary>");
    expect(gateway.getPayment(payment.id)?.status).toBe("requires_card");
  });

  it("name, expiry and CVC are ignored when a client sends them anyway — never read, never written back", async () => {
    const { deps, gateway, create, logs } = setup();
    const refused = create();
    const body = (card: string) =>
      new URLSearchParams({
        [CARD_FIELD]: card,
        name: "Zzyzx Qwfp",
        exp: "11/31",
        cvc: "987",
      }).toString();
    const send = (id: string, card: string): GatewayRequest => ({
      ...post(id, card),
      readBody: async () => body(card),
    });

    const res = await handleGateway(deps, send(refused.id, UNKNOWN_CARD));
    const page = text(res.body);
    expect(res.status).toBe(422);
    for (const sent of ["Zzyzx", "11/31", "987"])
      expect(page).not.toContain(sent);

    // And they decide nothing: an expired date or a missing CVC does not change what the test card does.
    const paid = create();
    expect(
      (await handleGateway(deps, send(paid.id, TEST_CARDS.success))).status,
    ).toBe(303);
    expect(gateway.getPayment(paid.id)?.status).toBe("succeeded");
    const written = logs.join("");
    for (const sent of ["Zzyzx", "11/31", "987"])
      expect(written).not.toContain(sent);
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

describe("the test cards of D15-A2 on the hosted page", () => {
  it.each([
    [
      "insufficientFunds",
      "insufficient_funds",
      "Na kartici nema dovoljno sredstava.",
    ],
    [
      "processingError",
      "processing_error",
      "Došlo je do greške u obradi plaćanja.",
    ],
  ] as const)(
    "%s: 303 to the return URL with status=declined&reason=%s; the page then says why",
    async (card, reason, sentence) => {
      const { deps, gateway, create } = setup();
      const payment = create();
      const back = `${input.returnUrl}?payment=${payment.id}&status=declined&reason=${reason}`;
      const res = await handleGateway(deps, post(payment.id, TEST_CARDS[card]));
      expect([res.status, res.headers?.Location]).toEqual([303, back]);
      expect(gateway.getPayment(payment.id)).toMatchObject({
        status: "declined",
        failureCode: reason,
      });

      const done = text((await handleGateway(deps, get(payment.id))).body);
      expect(done).toContain("Plaćanje je već završeno");
      expect(done).toContain(sentence);
      expect(done).not.toContain("<form");
      expect(done).toContain(`href="${back.replace(/&/g, "&amp;")}"`);
    },
  );

  it("3-D Secure: the card redirects (303) to this page, which shows the challenge instead of the card form", async () => {
    const { deps, gateway, create, fetchFn } = setup();
    const payment = create();
    const res = await handleGateway(
      deps,
      post(payment.id, TEST_CARDS.threeDSecure),
    );
    expect([res.status, res.headers?.Location, res.body]).toEqual([
      303,
      `/gateway/pay/${payment.id}`,
      "",
    ]);
    expect(gateway.getPayment(payment.id)?.step).toBe("three_d_secure");

    const shown = await handleGateway(deps, get(payment.id));
    const page = text(shown.body);
    expect(shown.status).toBe(200);
    expect(page).toContain(BANNER);
    expect(page).toContain("<h1>Potvrda banke (3-D Secure)</h1>");
    expect(page).toContain("Porudžbina ORD-2026-000123");
    expect(page).toContain("1.234,56");
    expect(page).toContain(
      `<form method="post" action="/gateway/pay/${payment.id}">`,
    );
    expect(page).toContain(
      '<button type="submit" name="challenge" value="approve">Potvrdite plaćanje</button>',
    );
    expect(page).toContain(
      '<button type="submit" name="challenge" value="fail" class="secondary">Odbijte potvrdu</button>',
    );
    // No card field, no card list, no script, nothing external; the same strict policy.
    expect(page).not.toContain("<input");
    expect(page).not.toContain("4242");
    expect(page).not.toMatch(/<script|<link|<img|src=|url\(| style="/i);
    expect(shown.headers?.["Content-Security-Policy"]).toMatch(
      /^default-src 'none'; style-src 'sha256-/,
    );
    // A card form sent again (another tab, the back button) lands on the challenge too; nothing was sent yet.
    const stale = await handleGateway(
      deps,
      post(payment.id, TEST_CARDS.success),
    );
    expect([stale.status, stale.headers?.Location]).toEqual([
      303,
      `/gateway/pay/${payment.id}`,
    ]);
    expect(gateway.getPayment(payment.id)?.status).toBe("requires_card");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    ["approve", "succeeded", "", "Kartica je prihvaćena."],
    [
      "fail",
      "declined",
      "&reason=authentication_failed",
      "Potvrda banke (3-D Secure) nije uspjela.",
    ],
  ] as const)(
    "3-D Secure %s: 303 to the return URL with status=%s; a second choice is the same redirect and no second event",
    async (decision, status, reason, sentence) => {
      const { deps, gateway, create, fetchFn } = setup();
      const payment = create();
      await handleGateway(deps, post(payment.id, TEST_CARDS.threeDSecure));
      const back = `${input.returnUrl}?payment=${payment.id}&status=${status}${reason}`;

      const res = await handleGateway(deps, choose(payment.id, decision));
      expect([res.status, res.headers?.Location, res.body]).toEqual([
        303,
        back,
        "",
      ]);
      expect(gateway.getPayment(payment.id)).toMatchObject({
        status,
        step: null,
      });
      for (const again of ["approve", "fail"]) {
        const twice = await handleGateway(deps, choose(payment.id, again));
        expect([twice.status, twice.headers?.Location]).toEqual([303, back]);
      }
      await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));

      const done = text((await handleGateway(deps, get(payment.id))).body);
      expect(done).toContain(sentence);
      expect(done).not.toContain("<form");
    },
  );

  it("a challenge choice that is not approve / fail is refused (400); one without an open challenge goes back to the card form", async () => {
    const { deps, gateway, create } = setup();
    const open = create();
    await handleGateway(deps, post(open.id, TEST_CARDS.threeDSecure));
    for (const bad of ["", "yes", "APPROVE"]) {
      const res = await handleGateway(deps, choose(open.id, bad));
      expect(res.status).toBe(400);
      expect(text(res.body)).toContain("Zahtjev nije ispravan");
    }
    expect(gateway.getPayment(open.id)?.step).toBe("three_d_secure");

    const noChallenge = create();
    const res = await handleGateway(deps, choose(noChallenge.id, "approve"));
    expect([res.status, res.headers?.Location]).toEqual([
      303,
      `/gateway/pay/${noChallenge.id}`,
    ]);
    expect(gateway.getPayment(noChallenge.id)).toMatchObject({
      status: "requires_card",
      step: "card",
    });
    expect(
      (await handleGateway(deps, choose("pay_unknown", "approve"))).status,
    ).toBe(404);
  });

  it("timeout: 303 back at once with status=processing; the page waits (it reloads itself) and then says what happened", async () => {
    const { deps, gateway, create, fetchFn } = setup(40);
    const payment = create();
    const back = `${input.returnUrl}?payment=${payment.id}&status=processing`;
    const res = await handleGateway(deps, post(payment.id, TEST_CARDS.timeout));
    expect([res.status, res.headers?.Location, res.body]).toEqual([
      303,
      back,
      "",
    ]);

    const waiting = await handleGateway(deps, get(payment.id));
    const page = text(waiting.body);
    expect(waiting.status).toBe(200);
    expect(page).toContain(BANNER);
    expect(page).toContain("<h1>Obrada plaćanja je u toku</h1>");
    expect(page).toContain(
      `<meta http-equiv="refresh" content="${PROCESSING_REFRESH_SECONDS}">`,
    );
    expect(page).toContain(`href="${back.replace(/&/g, "&amp;")}"`);
    expect(page).not.toMatch(/<form|<input|<script/);
    // Looking, and a card form sent again, change nothing: the same redirect, no event.
    const again = await handleGateway(
      deps,
      post(payment.id, TEST_CARDS.success),
    );
    expect([again.status, again.headers?.Location]).toEqual([303, back]);
    expect(gateway.getPayment(payment.id)).toMatchObject({
      status: "requires_card",
      step: "processing",
    });
    expect(fetchFn).not.toHaveBeenCalled();

    await vi.waitFor(() =>
      expect(gateway.getPayment(payment.id)?.status).toBe("declined"),
    );
    const done = text((await handleGateway(deps, get(payment.id))).body);
    expect(done).toContain("Plaćanje je već završeno");
    expect(done).toContain("Banka nije odgovorila na vrijeme.");
    expect(done).not.toContain("http-equiv");
    expect(done).toContain(
      `href="${input.returnUrl}?payment=${payment.id}&amp;status=declined&amp;reason=timeout"`,
    );
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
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
    // D15-A2: every other card, and the 3-D Secure choice.
    for (const card of [
      TEST_CARDS.insufficientFunds,
      TEST_CARDS.processingError,
      TEST_CARDS.timeout,
    ]) {
      expect((await submit(create().id, card)).status).toBe(303);
    }
    const challenged = create();
    expect((await submit(challenged.id, "4000 0000 0000 3220")).status).toBe(
      303,
    );
    const chosen = await fetch(`${base}/gateway/pay/${challenged.id}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ [CHALLENGE_FIELD]: "approve" }),
      redirect: "manual",
    });
    expect([chosen.status, chosen.headers.get("location")]).toEqual([
      303,
      `${input.returnUrl}?payment=${challenged.id}&status=succeeded`,
    ]);

    const written = logs.join("");
    // The requests and the completions were logged …
    expect(written).toContain(`"path":"/gateway/pay/${paid.id}"`);
    expect(written).toContain("payment completed");
    expect(written).toContain("3-D Secure challenge opened");
    // … without any number, in any spelling, and without the field's name.
    for (const card of [...Object.values(TEST_CARDS), UNKNOWN_CARD]) {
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
