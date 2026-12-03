/**
 * The payment callback (D11-B2c) against a real database: a correctly signed event becomes exactly ONE
 * `payment.event` job (ids only), enqueued by the web login without any user; a forged one leaves nothing.
 * The route file only passes PAYMENT_WEBHOOK_SECRET to this handler (it imports `server-only`, which Vitest cannot load).
 */
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { signatureHeader } from "@/mock-services/gateway-service";
import { closeDb } from "@/server/db/client";
import { withAnonymousTx, withSystemTx } from "@/server/db/tx";
import { handlePaymentCallback } from "@/server/http/payment-callback";
import { stopWebBoss } from "@/server/jobs/boss";

const run = randomBytes(4).toString("hex");
const SECRET = `callback-test-secret-${run}`.padEnd(32, "x");
const eventId = `evt_test${run}`;
const paymentId = `pay_test${run}`;
const body = JSON.stringify({
  id: eventId,
  type: "payment.succeeded",
  created: new Date().toISOString(),
  data: {
    paymentId,
    reference: "11111111-1111-4111-8111-111111111111",
    status: "succeeded",
    amountCents: 2420,
    currency: "EUR",
  },
});
const now = () => Math.floor(Date.now() / 1000);
const post = (raw: string, header: string) =>
  handlePaymentCallback(
    new Request("http://localhost/api/payments/callback", {
      method: "POST",
      headers: {
        "Gateway-Signature": header,
        "Content-Type": "application/json",
      },
      body: raw,
    }),
    { secret: SECRET },
  );

/** The jobs of this run, read as the worker would (horeca_worker). */
const jobs = () =>
  withSystemTx(async (tx) => {
    const res = await tx.execute<{ data: Record<string, unknown> }>(
      sql`select data from pgboss.job where name = 'payment.event' and data->>'paymentId' = ${paymentId}`,
    );
    return res.rows.map((r) => r.data);
  });

afterAll(async () => {
  await withSystemTx((tx) =>
    tx.execute(
      sql`delete from pgboss.job where name = 'payment.event' and data->>'paymentId' = ${paymentId}`,
    ),
  );
  await stopWebBoss();
  await closeDb();
});

describe("POST /api/payments/callback", () => {
  it("a forged signature → 401 and no job", async () => {
    const forged = signatureHeader("y".repeat(32), now(), body);
    expect((await post(body, forged)).status).toBe(401);
    expect(await jobs()).toEqual([]);
  });

  it("a signed event → 200 and ONE job with the two ids only; the gateway's retry → one more job (the worker dedupes)", async () => {
    const response = await post(body, signatureHeader(SECRET, now(), body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(await jobs()).toEqual([{ eventId, paymentId }]);

    // A retry of the same event (same id, new signature): accepted again; payment_events stops the double (D11-B2d).
    const retry = await post(body, signatureHeader(SECRET, now(), body));
    expect(retry.status).toBe(200);
    expect(await jobs()).toHaveLength(2);
  });

  it("the anonymous transaction sees no tenant data (no RLS context → every policy matches nothing)", async () => {
    const counts = await withAnonymousTx(async (tx) => {
      const res = await tx.execute<{ orders: number; payments: number }>(
        sql`select (select count(*)::int from orders) as orders, (select count(*)::int from payments) as payments`,
      );
      return res.rows[0]!;
    });
    expect(counts).toEqual({ orders: 0, payments: 0 });
  });
});
