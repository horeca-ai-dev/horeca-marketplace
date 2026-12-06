/**
 * PaymentProvider — our client of the card gateway (decision 012 §6; in the MVP the mock in `mock-services`).
 *
 *   POST {PAYMENT_GATEWAY_URL}/payments        Bearer PAYMENT_GATEWAY_API_KEY, Idempotency-Key → the payment
 *   GET  {PAYMENT_GATEWAY_URL}/payments/{id}   Bearer PAYMENT_GATEWAY_API_KEY → the payment (404 → null)
 *   POST {PAYMENT_GATEWAY_URL}/payments/{id}/refunds   Bearer key, Idempotency-Key → the refund (D12-B1)
 *
 * The same Idempotency-Key with the same body answers the SAME payment again — that is how "Platite" picks up an
 * attempt that is still open without creating a second one. The answer is EXTERNAL input: it is validated, and
 * anything unexpected (a non-2xx status, a timeout, a body of the wrong shape) is a `GatewayError` — the caller
 * decides what "no answer" means. Never called inside a transaction (rule 11).
 *
 * No card data passes through here: the buyer enters the card on the gateway's own hosted page.
 */
import { z } from "zod";
import { env } from "@/env.core";
import { CARD_FAILURE_CODES } from "@/lib/schemas/payment";

/** Rule 11: an external call in a web request waits 2–3 s at most. */
export const GATEWAY_TIMEOUT_MS = 2_500;
/** The worker asks the gateway for a payment's state (D11-B2d); a job has more time than a web request. */
export const GATEWAY_JOB_TIMEOUT_MS = 5_000;

export class GatewayError extends Error {
  override name = "GatewayError";
}

/** A gateway id (`pay_…`, `re_…`): letters, digits, `_` and `-` only — it ends up in our rows. */
const gatewayId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

/** One refund of a payment, as the gateway reports it (D12-B1). */
const providerRefundSchema = z.object({
  id: gatewayId,
  status: z.literal("succeeded"),
  amountCents: z.number().int().positive(),
  currency: z.literal("EUR"),
});
export type ProviderRefund = z.infer<typeof providerRefundSchema>;

/** The fields of the gateway's payment we use. Unknown fields are ignored. */
const providerPaymentSchema = z.object({
  id: z.string().min(1).max(64),
  status: z.enum(["requires_card", "succeeded", "declined"]),
  amountCents: z.number().int().positive(),
  currency: z.literal("EUR"),
  reference: z.string().min(1).max(64),
  hostedUrl: z.url({ protocol: /^https?$/ }).max(2048),
  /**
   * Why a `declined` payment was declined (D15-A2 / D16-B1). Only a reason to show: a missing, `null` or unknown value
   * becomes `null` instead of refusing the whole answer — the status above is what counts.
   */
  failureCode: z.enum(CARD_FAILURE_CODES).nullable().catch(null),
  /** What the gateway has paid back so far, and the refunds (D12-B1); a payment without refunds may omit them. */
  refundedCents: z.number().int().nonnegative().default(0),
  refunds: z.array(providerRefundSchema).max(100).default([]),
});
export type ProviderPayment = z.infer<typeof providerPaymentSchema>;

export type CreatePaymentRequest = {
  amountCents: number;
  /** Our `payments.id`; comes back in every event. */
  reference: string;
  /** Where the gateway sends the buyer after the card page. */
  returnUrl: string;
  /** Where the gateway POSTs the signed events. */
  callbackUrl: string;
  /** Shown on the card page: the order number. */
  description: string;
};

export interface PaymentProvider {
  createPayment(
    request: CreatePaymentRequest,
    idempotencyKey: string,
  ): Promise<ProviderPayment>;
  /** The gateway's payment as it is NOW; `null` when the gateway does not know the id. */
  getPayment(id: string): Promise<ProviderPayment | null>;
  /**
   * Pays `amountCents` of a succeeded payment back (D12-B1; the worker's `payment.refund`). The same
   * `idempotencyKey` with the same amount answers the same refund; anything but 2xx (409: not refundable or the key
   * reused with another amount) is a `GatewayError` — the job is tried again.
   */
  refundPayment(
    id: string,
    amountCents: number,
    idempotencyKey: string,
  ): Promise<ProviderRefund>;
}

/** `{PAYMENT_GATEWAY_URL}/{path}`. */
function gatewayUrl(path: string): URL {
  const base = env.PAYMENT_GATEWAY_URL;
  return new URL(path, base.endsWith("/") ? base : `${base}/`);
}

/** One call to the gateway; `null` only for a 404 when `notFoundIsNull`. Every other unusable answer throws. */
async function callGateway<T>(
  schema: z.ZodType<T>,
  url: URL,
  init: RequestInit,
  timeoutMs: number,
  notFoundIsNull = false,
): Promise<T | null> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new GatewayError(
      `the gateway did not answer (${(error as Error).name})`,
    );
  }
  if (notFoundIsNull && response.status === 404) return null;
  if (!response.ok) {
    throw new GatewayError(`the gateway answered ${response.status}`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new GatewayError("the gateway's answer is not JSON");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new GatewayError("the gateway's answer has an unexpected shape");
  }
  return parsed.data;
}

export const httpPaymentProvider: PaymentProvider = {
  async createPayment(request, idempotencyKey) {
    const payment = await callGateway(
      providerPaymentSchema,
      gatewayUrl("payments"),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.PAYMENT_GATEWAY_API_KEY}`,
          "Idempotency-Key": idempotencyKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...request, currency: "EUR" }),
      },
      GATEWAY_TIMEOUT_MS,
    );
    return payment!;
  },

  getPayment(id) {
    return callGateway(
      providerPaymentSchema,
      gatewayUrl(`payments/${encodeURIComponent(id)}`),
      { headers: { Authorization: `Bearer ${env.PAYMENT_GATEWAY_API_KEY}` } },
      GATEWAY_JOB_TIMEOUT_MS,
      true,
    );
  },

  async refundPayment(id, amountCents, idempotencyKey) {
    const refund = await callGateway(
      providerRefundSchema,
      gatewayUrl(`payments/${encodeURIComponent(id)}/refunds`),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.PAYMENT_GATEWAY_API_KEY}`,
          "Idempotency-Key": idempotencyKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amountCents }),
      },
      GATEWAY_JOB_TIMEOUT_MS,
    );
    return refund!;
  },
};
