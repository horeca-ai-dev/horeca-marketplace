/**
 * payOrder — the buyer's "Platite" (D11-B2; matrix: payment.payByCard; decision 012 §6). Contract:
 * `src/lib/schemas/payment.ts`.
 *
 * Takes the ACTOR, not a transaction, like `placeOrder`: it calls the gateway (`createPayment`, 2–3 s) — an external
 * call, which must not run inside a transaction (rule 11) — and opens its own transactions around it.
 *
 * D11-B2a: the final signature with a STUB body, so the order screen's button can be written now. It checks the
 * policy and the input and then throws "not implemented"; the real body arrives with D11-B2b.
 */
import {
  payOrderSchema,
  type PayOrderInput,
  type PayOrderResult,
} from "@/lib/schemas/payment";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";

export async function payOrder(
  actor: Actor,
  rawInput: PayOrderInput,
): Promise<PayOrderResult> {
  assertCan(actor, "payment.payByCard");
  // A malformed id is "no such order" (404), like getOrder — not a Validation error.
  const parsed = payOrderSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  throw new Error("payOrder is not implemented yet (D11-B2b).");
}
