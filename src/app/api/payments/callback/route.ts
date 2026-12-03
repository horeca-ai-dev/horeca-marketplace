/**
 * POST /api/payments/callback (D11-B2c) — one of the allowed route handlers (CLAUDE.md rule 5: the payment callback).
 * No login: the card gateway calls it. It only verifies the signature and enqueues one job; the flow is in
 * src/server/http/payment-callback.ts.
 *
 *   200  signed event, job enqueued
 *   400  signed, but not an event · 401 missing / malformed / expired / wrong signature · 413 too large
 *   500  the job could not be enqueued (the gateway sends the event again)
 *
 * Errors are application/problem+json.
 */
import { env } from "@/env";
import { handlePaymentCallback } from "@/server/http/payment-callback";
import { problemFromError } from "@/server/http/problem";

export async function POST(request: Request) {
  try {
    return await handlePaymentCallback(request, {
      secret: env.PAYMENT_WEBHOOK_SECRET,
    });
  } catch (error) {
    return problemFromError(error);
  }
}
