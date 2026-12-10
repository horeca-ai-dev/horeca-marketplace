/**
 * The gateway over HTTP (D10-B3b): the API with its own key and Idempotency-Key, refunds (D12-B1), the admin behind
 * basic auth with the replay, and a real callback receiver that checks the signature over the raw body. Logs never hold a key, a
 * password or a card number.
 */
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLogger } from "@/server/logger";
import { adminCredentials, escapeHtml, isAdmin } from "./gateway-api";
import { createGateway } from "./gateway-service";
import {
  TEST_CARDS,
  type GatewayPayment,
  type GatewayRefund,
} from "./gateway-types";
import { createMockServer } from "./http";
import { createStockStore } from "./stock-store";

const API_KEY = "gateway-api-key-for-tests";
const SUPPLIER_KEY = "supplier-key-for-tests";
const SECRET = "w".repeat(40);
const ADMIN = { user: "admin", password: "admin-password-123" };
const logs: string[] = [];
const log = createLogger({
  level: "debug",
  destination: new Writable({
    write(chunk: Buffer, _encoding, done) {
      logs.push(chunk.toString());
      done();
    },
  }),
});

/** Our platform's side, for the test: records what arrives and checks the signature over the RAW body. */
const received: {
  eventId: string;
  paymentId: string;
  valid: boolean;
  type?: string;
}[] = [];
const receiver: Server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(
      String(req.headers["gateway-signature"]),
    );
    const valid =
      match !== null &&
      createHmac("sha256", SECRET)
        .update(`${match[1]}.${raw}`)
        .digest("hex") === match[2];
    const event = JSON.parse(raw) as {
      id: string;
      type: string;
      data: { paymentId: string };
    };
    received.push({
      eventId: event.id,
      paymentId: event.data.paymentId,
      valid,
      ...(event.type === "refund.succeeded" ? { type: event.type } : {}),
    });
    res.writeHead(200).end();
  });
});

const store = createStockStore({ seed: {}, defaultQty: 1, behaviour: {} });
const gateway = createGateway({
  publicUrl: "https://horeca.example",
  webhookSecret: SECRET,
  log,
  retryDelaysMs: [0],
});
const server = createMockServer({
  supplierApiKey: SUPPLIER_KEY,
  behaviour: {},
  store,
  log,
  gateway: { gateway, apiKey: API_KEY, admin: ADMIN },
});
const closedAdmin = createMockServer({
  supplierApiKey: SUPPLIER_KEY,
  behaviour: {},
  store,
  log,
  gateway: { gateway, apiKey: API_KEY },
});
let base = "";
let closedBase = "";
let callbackUrl = "";

const listen = async (s: Server) => {
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};
beforeAll(async () => {
  base = await listen(server);
  closedBase = await listen(closedAdmin);
  callbackUrl = `${await listen(receiver)}/api/payments/callback`;
});
afterAll(async () => {
  for (const s of [server, closedAdmin, receiver])
    await new Promise((resolve) => s.close(resolve));
});

const body = () => ({
  amountCents: 5055,
  currency: "EUR",
  reference: "our-payment-1",
  returnUrl: "https://horeca.example/kupac/porudzbine/1/placanje",
  callbackUrl,
  description: "Porudžbina ORD-2026-000123",
});
const create = (
  payload: unknown,
  headers: Record<string, string> = {
    authorization: `Bearer ${API_KEY}`,
    "idempotency-key": "key-1",
  },
) =>
  fetch(`${base}/gateway/payments`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
const basic = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

describe("POST /gateway/payments", () => {
  it("needs the gateway's own key (the supplier key does not work)", async () => {
    for (const authorization of [
      undefined,
      "Bearer wrong",
      `Bearer ${SUPPLIER_KEY}`,
    ]) {
      const res = await create(body(), {
        ...(authorization ? { authorization } : {}),
        "idempotency-key": "k",
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
    }
  });

  it("needs an Idempotency-Key, valid JSON and a valid payment", async () => {
    const auth = { authorization: `Bearer ${API_KEY}` };
    expect((await create(body(), auth)).status).toBe(400);
    expect(
      (await create(body(), { ...auth, "idempotency-key": "x".repeat(256) }))
        .status,
    ).toBe(400);
    expect(
      (await create("{not json", { ...auth, "idempotency-key": "k" })).status,
    ).toBe(400);
    const invalid = await create(
      { ...body(), currency: "USD", amountCents: 0 },
      { ...auth, "idempotency-key": "k" },
    );
    expect(invalid.status).toBe(422);
    expect(invalid.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    const problem = (await invalid.json()) as { errors: { path: string }[] };
    expect(problem.errors.map((e) => e.path).sort()).toEqual([
      "amountCents",
      "currency",
    ]);
  });

  it("creates a payment; the same key returns it again; the same key with another payment is 409", async () => {
    const res = await create(body());
    expect(res.status).toBe(200);
    const payment = (await res.json()) as GatewayPayment;
    expect(payment).toMatchObject({
      status: "requires_card",
      amountCents: 5055,
      hostedUrl: `https://horeca.example/gateway/pay/${payment.id}`,
    });
    const again = (await (await create(body())).json()) as GatewayPayment;
    expect(again.id).toBe(payment.id);
    expect((await create({ ...body(), amountCents: 1 })).status).toBe(409);
  });
});

describe("GET /gateway/payments/{id}", () => {
  it("the status with the key; 401 without; 404 for an unknown id", async () => {
    const created = (await (
      await create(body(), {
        authorization: `Bearer ${API_KEY}`,
        "idempotency-key": "key-get",
      })
    ).json()) as GatewayPayment;
    const url = `${base}/gateway/payments/${created.id}`;
    expect((await fetch(url)).status).toBe(401);
    const auth = { headers: { authorization: `Bearer ${API_KEY}` } };
    const res = await fetch(url, auth);
    expect(res.status).toBe(200);
    expect(((await res.json()) as GatewayPayment).status).toBe("requires_card");
    gateway.payWithCard(created.id, TEST_CARDS.success);
    expect(
      ((await (await fetch(url, auth)).json()) as GatewayPayment).status,
    ).toBe("succeeded");
    expect(
      (await fetch(`${base}/gateway/payments/pay_unknown`, auth)).status,
    ).toBe(404);
  });
});

describe("POST /gateway/payments/{id}/refunds", () => {
  const refund = (
    id: string,
    payload: unknown,
    headers: Record<string, string> = {
      authorization: `Bearer ${API_KEY}`,
      "idempotency-key": "refund-1",
    },
  ) =>
    fetch(`${base}/gateway/payments/${id}/refunds`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
  const newPayment = async (key: string) =>
    (await (
      await create(body(), {
        authorization: `Bearer ${API_KEY}`,
        "idempotency-key": key,
      })
    ).json()) as GatewayPayment;

  it("needs the key, an Idempotency-Key, JSON and a positive integer amount (nothing else)", async () => {
    const { id } = await newPayment("key-refund-input");
    gateway.payWithCard(id, TEST_CARDS.success);
    for (const authorization of [undefined, `Bearer ${SUPPLIER_KEY}`]) {
      const res = await refund(
        id,
        { amountCents: 1 },
        {
          ...(authorization ? { authorization } : {}),
          "idempotency-key": "k",
        },
      );
      expect(res.status).toBe(401);
    }
    const auth = { authorization: `Bearer ${API_KEY}` };
    expect((await refund(id, { amountCents: 1 }, auth)).status).toBe(400);
    expect(
      (await refund(id, "{", { ...auth, "idempotency-key": "k" })).status,
    ).toBe(400);
    for (const bad of [
      { amountCents: 0 },
      { amountCents: 1.5 },
      { amountCents: 1, reason: "x" },
      {},
    ]) {
      expect(
        (await refund(id, bad, { ...auth, "idempotency-key": "k" })).status,
      ).toBe(422);
    }
    const after = await fetch(`${base}/gateway/payments/${id}`, {
      headers: auth,
    });
    expect(((await after.json()) as GatewayPayment).refundedCents).toBe(0);
  });

  it("404 unknown payment; 409 not_paid before the card; 200 the refund; 409 exceeds_remaining; a reused key with another amount 409", async () => {
    expect((await refund("pay_unknown", { amountCents: 1 })).status).toBe(404);
    const { id } = await newPayment("key-refund-flow");

    const early = await refund(id, { amountCents: 1 });
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({ reason: "not_paid" });

    gateway.payWithCard(id, TEST_CARDS.success);
    const res = await refund(id, { amountCents: 2055 });
    expect(res.status).toBe(200);
    const made = (await res.json()) as GatewayRefund;
    expect(made).toMatchObject({
      paymentId: id,
      status: "succeeded",
      amountCents: 2055,
      currency: "EUR",
    });
    // The same key and body again: the same refund.
    expect(await (await refund(id, { amountCents: 2055 })).json()).toEqual(
      made,
    );
    const reused = await refund(id, { amountCents: 1 });
    expect(reused.status).toBe(409);
    expect(await reused.json()).not.toHaveProperty("reason");

    const tooMuch = await refund(
      id,
      { amountCents: 3001 },
      { authorization: `Bearer ${API_KEY}`, "idempotency-key": "refund-2" },
    );
    expect(tooMuch.status).toBe(409);
    expect(await tooMuch.json()).toMatchObject({ reason: "exceeds_remaining" });

    const payment = (await (
      await fetch(`${base}/gateway/payments/${id}`, {
        headers: { authorization: `Bearer ${API_KEY}` },
      })
    ).json()) as GatewayPayment;
    expect(payment).toMatchObject({ status: "succeeded", refundedCents: 2055 });
    expect(payment.refunds).toEqual([made]);

    // Our platform gets ONE signed refund.succeeded for it (after the payment's own event).
    await vi.waitFor(() =>
      expect(
        received.filter(
          (r) => r.paymentId === id && r.type === "refund.succeeded",
        ),
      ).toHaveLength(1),
    );
    expect(
      received.filter((r) => r.paymentId === id).every((r) => r.valid),
    ).toBe(true);
  });

  it("GET on the refunds path is 405", async () => {
    const res = await fetch(`${base}/gateway/payments/pay_1/refunds`, {
      headers: { authorization: `Bearer ${API_KEY}` },
    });
    expect([res.status, res.headers.get("allow")]).toEqual([405, "POST"]);
  });
});

describe("admin", () => {
  it("is closed (404) when no credentials are configured", async () => {
    for (const [method, path] of [
      ["GET", "/gateway/admin"],
      ["POST", "/gateway/admin/replay-last-callback"],
    ] as const) {
      const res = await fetch(`${closedBase}${path}`, {
        method,
        headers: { authorization: basic(ADMIN.user, ADMIN.password) },
      });
      expect(res.status).toBe(404);
    }
  });

  it("asks for basic auth; a wrong user or password is refused", async () => {
    for (const authorization of [
      undefined,
      basic("admin", "wrong-password-1"),
      basic("root", ADMIN.password),
      `Bearer ${API_KEY}`,
    ]) {
      const res = await fetch(`${base}/gateway/admin`, {
        headers: authorization ? { authorization } : {},
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain("Basic");
    }
  });

  it("the page has the replay button; the replay sends the last event again with the same id and a valid signature", async () => {
    const auth = { authorization: basic(ADMIN.user, ADMIN.password) };
    const page = await fetch(`${base}/gateway/admin`, { headers: auth });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await page.text()).toContain("Replay last callback");

    const created = (await (
      await create(body(), {
        authorization: `Bearer ${API_KEY}`,
        "idempotency-key": "key-replay",
      })
    ).json()) as GatewayPayment;
    gateway.payWithCard(created.id, TEST_CARDS.declined);
    // Earlier tests' callbacks may still arrive: wait for THIS payment's event.
    await vi.waitFor(() =>
      expect(received.some((r) => r.paymentId === created.id)).toBe(true),
    );
    const lastId = received.find((r) => r.paymentId === created.id)!.eventId;
    const ofThisPayment = () =>
      received.filter((r) => r.paymentId === created.id);

    const replay = await fetch(`${base}/gateway/admin/replay-last-callback`, {
      method: "POST",
      headers: auth,
    });
    expect(replay.status).toBe(200);
    const text = await replay.text();
    expect(text).toContain(lastId);
    expect(text).toContain("delivered (2xx)");
    expect(ofThisPayment()).toEqual([
      { eventId: lastId, paymentId: created.id, valid: true },
      { eventId: lastId, paymentId: created.id, valid: true },
    ]);
    expect(received.every((r) => r.valid)).toBe(true);
  });

  it("a replay sent from another site is refused (403)", async () => {
    const res = await fetch(`${base}/gateway/admin/replay-last-callback`, {
      method: "POST",
      headers: {
        authorization: basic(ADMIN.user, ADMIN.password),
        origin: "https://evil.example",
      },
    });
    expect(res.status).toBe(403);
    const same = await fetch(`${base}/gateway/admin/replay-last-callback`, {
      method: "POST",
      headers: {
        authorization: basic(ADMIN.user, ADMIN.password),
        origin: base,
      },
    });
    expect(same.status).toBe(200);
  });

  it("credentials: both or neither; escapeHtml; isAdmin with no admin", () => {
    expect(adminCredentials(undefined, undefined)).toBeUndefined();
    expect(adminCredentials("a", "b")).toEqual({ user: "a", password: "b" });
    expect(() => adminCredentials("a", undefined)).toThrow(/both/);
    expect(() => adminCredentials(undefined, "b")).toThrow(/both/);
    expect(isAdmin(basic("a", "b"), undefined)).toBe(false);
    expect(isAdmin(basic("admin", ADMIN.password), ADMIN)).toBe(true);
    expect(
      isAdmin("Basic " + Buffer.from("no-colon").toString("base64"), ADMIN),
    ).toBe(false);
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });
});

describe("logs", () => {
  it("never hold the API key, the admin password, the webhook secret or a card number", () => {
    const everything = logs.join("\n");
    for (const secret of [
      API_KEY,
      ADMIN.password,
      SECRET,
      TEST_CARDS.success,
      TEST_CARDS.declined,
    ]) {
      expect(everything).not.toContain(secret);
    }
  });
});
