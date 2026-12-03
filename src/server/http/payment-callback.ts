/**
 * The payment callback, step by step (D11-B2c; CLAUDE.md rule 5; decision 012 §6). The route file only calls this,
 * so the whole flow can be tested without Next.js.
 *
 *   1. read the RAW body (at most 64 KB) — the signature is over these exact bytes
 *   2. verify `Gateway-Signature` (HMAC-SHA256, constant time, `t` within 5 minutes)  → 401 when it does not hold
 *   3. the event's ids, from the JSON                                                    → 400 when they are missing
 *   4. ONE transaction that enqueues ONE `payment.event` job                             → 200
 *
 * Nothing else happens here: the worker (D11-B2d) dedupes on the event id and asks the gateway itself for the
 * payment's state. This route reads no table: our `payments` row always exists before the gateway knows its
 * reference, and an unknown payment is the worker's to log (decided 03.12.2026). Any failure to enqueue answers 500,
 * so the gateway sends the event again. No card data ever reaches this route; nothing of the body is logged.
 */
import { z } from "zod";
import { withAnonymousTx, type Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { PAYMENT_EVENT_RETRY, queues } from "@/server/jobs/queues";
import { getLogger } from "@/server/logger";
import { verifySignature } from "@/server/payments/signature";
import { problem } from "./problem";
import { BodyTooLarge, readBodyLimited } from "./read-body-limited";

const log = getLogger("payment-callback");

/** A gateway event is a few hundred bytes; anything this big is not one. */
export const MAX_CALLBACK_BYTES = 64 * 1024;
export const SIGNATURE_HEADER = "Gateway-Signature";

/** The two ids the job needs; the rest of the event (type, amount, status) is not trusted — the worker re-asks. */
const eventIds = z.object({
  id: queues["payment.event"].shape.eventId,
  data: z.object({ paymentId: queues["payment.event"].shape.paymentId }),
});

export type PaymentCallbackDeps = {
  /** PAYMENT_WEBHOOK_SECRET. */
  secret: string;
  /** Unix seconds; injected for tests. */
  now?: () => number;
  /** Injected for tests; one anonymous transaction by default. */
  withTx?: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
};

export async function handlePaymentCallback(
  request: Request,
  {
    secret,
    now = () => Math.floor(Date.now() / 1000),
    withTx = withAnonymousTx,
  }: PaymentCallbackDeps,
): Promise<Response> {
  let rawBody: string;
  try {
    rawBody = (await readBodyLimited(request, MAX_CALLBACK_BYTES)).toString(
      "utf8",
    );
  } catch (error) {
    if (error instanceof BodyTooLarge) {
      return problem(413, "PAYLOAD_TOO_LARGE", "The event is too large.");
    }
    throw error;
  }

  const check = verifySignature(
    rawBody,
    request.headers.get(SIGNATURE_HEADER),
    secret,
    now(),
  );
  if (!check.ok) {
    log.warn({ reason: check.reason }, "payment callback refused: signature");
    return problem(401, "BAD_SIGNATURE", "The signature is not valid.");
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    json = null;
  }
  const parsed = eventIds.safeParse(json);
  if (!parsed.success) {
    log.warn("payment callback refused: signed, but not an event");
    return problem(400, "BAD_EVENT", "The body is not a payment event.");
  }

  const payload = {
    eventId: parsed.data.id,
    paymentId: parsed.data.data.paymentId,
  };
  try {
    await withTx((tx) =>
      enqueue(tx, "payment.event", payload, PAYMENT_EVENT_RETRY),
    );
  } catch (error) {
    log.error({ err: error, ...payload }, "payment event not enqueued");
    return problem(500, "INTERNAL", "Please send the event again.");
  }
  log.info(payload, "payment event enqueued");
  return Response.json(
    { received: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
