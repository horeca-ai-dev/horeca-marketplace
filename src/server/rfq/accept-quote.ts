/**
 * `rfqQuote.accept` (stretch S5, S5-B2, ADR 019): the buyer accepts a quote of its own RFQ and so places an order.
 *
 * Like `placeOrder` it takes the ACTOR, not a transaction: the order is written in one transaction, and the card
 * payment of a `platform` order starts only AFTER that commit (D11-B2), so its hosted-page URL can be answered.
 *
 * The transaction, in this order:
 *   1. the quote (the buyer's own, else NotFound), then its RFQ locked `FOR UPDATE` — two accepts, or an accept and a
 *      close, of one RFQ wait for each other, so the second one sees the first one's result;
 *   2. checks: the quote `submitted` (accepted twice, or rejected → 409 RFQ_QUOTE_NOT_OPEN), the RFQ `open`
 *      (409 RFQ_CLOSED), the quote not past its `valid_until` (409 RFQ_QUOTE_EXPIRED);
 *   3. the quote `accepted`, the other `submitted` ones `rejected`, the RFQ `closed` — BEFORE the order: the
 *      `orders_insert` policy (migration 0015) lets an order name only a quote that is already `accepted`;
 *   4. `createOrder` with source `rfq`: one sub-order of the quote's supplier with one line (no product,
 *      `price_source = 'rfq'`, SKU = the RFQ number, name = its title, the quote's price and VAT rate, the RFQ's
 *      quantity and unit). Its rules apply as to any order: `direct` only under an active contract, the delivery
 *      location not archived (DELIVERY_LOCATION_ARCHIVED), not the buyer's own company (SAME_COMPANY).
 * No stock check: the item is not in the supplier's stock API (the `supplier.submit` job does not send it either).
 * Any error rolls everything back: the quote stays `submitted`, the RFQ `open`.
 */
import { createHash } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import type { PlacedOrder, PurchaseMode } from "@/lib/schemas/checkout";
import {
  type AcceptRfqQuoteInput,
  acceptRfqQuoteSchema,
} from "@/lib/schemas/rfq";
import { paymentRedirectOf } from "@/server/checkout/checkout";
import { rfqInvitations, rfqQuotes, rfqRequests } from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { createOrder } from "@/server/domain/create-order";
import { Conflict, NotFound } from "@/server/domain/errors";
import { lineAmounts } from "@/server/domain/money";
import { assertCan } from "@/server/domain/policy";
import { dateWindow, quoteState } from "@/server/domain/rfq";
import { parseInput } from "@/server/domain/validation";
import type { PaymentDeps } from "@/server/payments/pay-order";

/** The order's idempotency key: one order per quote, whatever happens (ADR 019 §5). */
export const rfqOrderKey = (quoteId: string) => `rfq-quote:${quoteId}`;

/** Accepts the quote; answers the placed order (with `paymentRedirectUrl` for a `platform` order). */
export async function acceptRfqQuote(
  actor: Actor,
  rawInput: AcceptRfqQuoteInput,
  deps: PaymentDeps = {},
): Promise<PlacedOrder> {
  assertCan(actor, "rfqQuote.accept");
  const input = parseInput(acceptRfqQuoteSchema, rawInput);
  const order = await withTx(actor, (tx) =>
    acceptInTransaction(tx, actor, input),
  );
  if (order.platformGrossCents === 0) return order;
  return {
    ...order,
    paymentRedirectUrl: await paymentRedirectOf(actor, order, deps),
  };
}

async function acceptInTransaction(
  tx: Tx,
  actor: Actor,
  input: { quoteId: string; mode: PurchaseMode },
): Promise<PlacedOrder> {
  const [found] = await tx
    .select({ rfqId: rfqQuotes.rfqId })
    .from(rfqQuotes)
    .where(
      and(
        eq(rfqQuotes.id, input.quoteId),
        eq(rfqQuotes.buyerOrgId, actor.orgId),
      ),
    );
  if (!found) throw new NotFound();

  const [rfq] = await tx
    .select()
    .from(rfqRequests)
    .where(
      and(
        eq(rfqRequests.id, found.rfqId),
        eq(rfqRequests.buyerOrgId, actor.orgId),
      ),
    )
    .for("update");
  if (!rfq) throw new NotFound();
  // Read again under the lock: a concurrent accept or close has finished by now.
  const [quote] = await tx
    .select()
    .from(rfqQuotes)
    .where(eq(rfqQuotes.id, input.quoteId));
  if (!quote) throw new NotFound();

  if (quote.status !== "submitted") {
    throw new Conflict("This quote was already accepted or rejected.", {
      reason: "RFQ_QUOTE_NOT_OPEN",
    });
  }
  if (rfq.status !== "open") {
    throw new Conflict("This request for quote is closed.", {
      reason: "RFQ_CLOSED",
    });
  }
  const { today } = await dateWindow(tx, 0);
  if (quoteState(quote.status, quote.validUntil, today) === "expired") {
    throw new Conflict("This quote has expired.", {
      reason: "RFQ_QUOTE_EXPIRED",
    });
  }

  const now = new Date();
  await tx
    .update(rfqQuotes)
    .set({ status: "accepted", decidedAt: now })
    .where(eq(rfqQuotes.id, quote.id));
  await tx
    .update(rfqQuotes)
    .set({ status: "rejected", decidedAt: now })
    .where(
      and(
        eq(rfqQuotes.rfqId, rfq.id),
        ne(rfqQuotes.id, quote.id),
        eq(rfqQuotes.status, "submitted"),
      ),
    );
  await tx
    .update(rfqRequests)
    .set({ status: "closed", closedAt: now })
    .where(eq(rfqRequests.id, rfq.id));

  const [invitation] = await tx
    .select({ name: rfqInvitations.supplierName })
    .from(rfqInvitations)
    .where(
      and(
        eq(rfqInvitations.rfqId, rfq.id),
        eq(rfqInvitations.supplierOrgId, quote.supplierOrgId),
      ),
    );

  return createOrder(tx, actor, {
    source: "rfq",
    rfqQuoteId: quote.id,
    idempotencyKey: rfqOrderKey(quote.id),
    requestHash: createHash("sha256")
      .update(`${quote.id}:${input.mode}`)
      .digest("hex"),
    deliveryLocationId: rfq.deliveryLocationId,
    groups: [
      {
        supplierOrgId: quote.supplierOrgId,
        supplierName: invitation?.name ?? "",
        mode: input.mode,
        lines: [
          {
            productId: null,
            priceSource: "rfq",
            sku: rfq.number,
            name: rfq.title,
            unit: rfq.unit,
            quantity: rfq.quantity,
            unitPriceCents: quote.unitPriceCents,
            vatRateBps: quote.vatRateBps,
            ...lineAmounts({
              unitPriceCents: quote.unitPriceCents,
              quantity: rfq.quantity,
              vatRateBps: quote.vatRateBps,
            }),
          },
        ],
      },
    ],
  });
}
