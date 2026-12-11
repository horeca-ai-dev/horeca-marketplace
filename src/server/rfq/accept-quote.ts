/**
 * `rfqQuote.accept` (stretch S5, S5-B2, ADR 019): the buyer accepts a quote of its own RFQ and so places an order.
 *
 * Like `placeOrder` it takes the ACTOR, not a transaction: the order is written in one transaction (the quote locked,
 * checked `submitted` and not expired, the RFQ `open` → `createOrder` with source `rfq` and one line from the quote →
 * the quote `accepted`, the others `rejected`, the RFQ `closed`), and the card payment of a `platform` order starts
 * only AFTER that commit (D11-B2), so its hosted-page URL can be answered.
 *
 * Errors: another organization's quote → NotFound; 409 RFQ_CLOSED, RFQ_QUOTE_NOT_OPEN (accepted twice, or rejected),
 * RFQ_QUOTE_EXPIRED; the rules of every order from `createOrder`: `direct` without an active contract, an archived
 * delivery location (DELIVERY_LOCATION_ARCHIVED), the buyer's own company (SAME_COMPANY).
 *
 * PART 1 = STUB (issue 355): the policy and the input are checked, then NotFound (no quote exists yet).
 */
import type { PlacedOrder } from "@/lib/schemas/checkout";
import {
  type AcceptRfqQuoteInput,
  acceptRfqQuoteSchema,
} from "@/lib/schemas/rfq";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";
import type { PaymentDeps } from "@/server/payments/pay-order";

/** Accepts the quote; answers the placed order (with `paymentRedirectUrl` for a `platform` order). */
export async function acceptRfqQuote(
  actor: Actor,
  rawInput: AcceptRfqQuoteInput,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- used from part 3 on (the card payment)
  deps: PaymentDeps = {},
): Promise<PlacedOrder> {
  assertCan(actor, "rfqQuote.accept");
  parseInput(acceptRfqQuoteSchema, rawInput);
  throw new NotFound();
}
