"use server";
/**
 * Server Actions of request for quote (stretch S5, S5-B1, ADR 019; matrix: rfq.create, rfq.close, rfqQuote.submit,
 * rfqQuote.accept). The services are `src/server/domain/rfq.ts` and `src/server/rfq/accept-quote.ts`, the contract
 * `src/lib/schemas/rfq.ts`.
 *
 * Writes only. The screens read in their Server Components (inside `withTx(actor)`, rule 4): `listRfqs`, `getRfq`,
 * and for the RFQ form `listRfqSuppliers` + the buyer's delivery locations.
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors? } }` (safe-action.ts): CONFLICT with reason
 * RFQ_CLOSED, RFQ_QUOTES_DUE_PASSED, RFQ_QUOTE_ALREADY_SUBMITTED, RFQ_QUOTE_NOT_OPEN, RFQ_QUOTE_EXPIRED,
 * SUPPLIER_SUSPENDED, DELIVERY_LOCATION_ARCHIVED or SAME_COMPANY; VALIDATION with `fieldErrors` (`quotesDueOn`,
 * `supplierOrgIds`, `vatRateBps`, `validUntil`, …); NOT_FOUND for an RFQ or quote of another organization (or an RFQ
 * the supplier is not invited to).
 */
import {
  acceptRfqQuoteSchema,
  closeRfqSchema,
  createRfqSchema,
  submitRfqQuoteSchema,
} from "@/lib/schemas/rfq";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import { closeRfq, createRfq, submitRfqQuote } from "@/server/domain/rfq";
import { acceptRfqQuote } from "@/server/rfq/accept-quote";

/** The buyer sends an RFQ; answers the stored `RfqDetail`. */
export const createRfqAction = actorAction
  .inputSchema(createRfqSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => createRfq(tx, ctx.actor, parsedInput)),
  );

/** The buyer closes its RFQ; answers the `RfqDetail`. */
export const closeRfqAction = actorAction
  .inputSchema(closeRfqSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => closeRfq(tx, ctx.actor, parsedInput)),
  );

/** An invited supplier quotes; answers the `RfqDetail` as the supplier sees it. */
export const submitRfqQuoteAction = actorAction
  .inputSchema(submitRfqQuoteSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => submitRfqQuote(tx, ctx.actor, parsedInput)),
  );

/**
 * The buyer accepts a quote; answers the `PlacedOrder` (like the checkout). A `platform` order: send the buyer to
 * `paymentRedirectUrl` (or, when it is `null`, to the order page, which offers "Platite").
 */
export const acceptRfqQuoteAction = actorAction
  .inputSchema(acceptRfqQuoteSchema)
  .action(({ ctx, parsedInput }) => acceptRfqQuote(ctx.actor, parsedInput));
