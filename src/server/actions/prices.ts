"use server";
/**
 * Server Actions of the supplier's price editor (stretch S1, S1-B1; matrix: priceTier.manage, buyerPrice.manage). The
 * services are `src/server/domain/prices.ts`, the contract `src/lib/schemas/pricing.ts`.
 *
 * Writes only. The editor reads `getProductPricing` in its Server Component (inside `withTx(actor)`, rule 4); the
 * buyers it may name are its ACTIVE contracts (`listAgreements` with `status: "active"`).
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors? } }` (safe-action.ts): CONFLICT with reason
 * SUPPLIER_SUSPENDED, BUYER_PRICE_AGREEMENT_REQUIRED or BUYER_PRICE_OVERLAP (no reason: an archived product);
 * VALIDATION with `fieldErrors` (`tiers`, `validTo`, …); NOT_FOUND for another supplier's product or price.
 */
import {
  createBuyerPriceSchema,
  deleteBuyerPriceSchema,
  setPriceTiersSchema,
} from "@/lib/schemas/pricing";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import {
  createBuyerPrice,
  deleteBuyerPrice,
  setPriceTiers,
} from "@/server/domain/prices";

/** Replaces all tiers of a product; answers them sorted by quantity. */
export const setPriceTiersAction = actorAction
  .inputSchema(setPriceTiersSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => setPriceTiers(tx, ctx.actor, parsedInput)),
  );

/** Adds a buyer price; answers the stored `BuyerPriceView`. */
export const createBuyerPriceAction = actorAction
  .inputSchema(createBuyerPriceSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => createBuyerPrice(tx, ctx.actor, parsedInput)),
  );

/** Deletes a buyer price. */
export const deleteBuyerPriceAction = actorAction
  .inputSchema(deleteBuyerPriceSchema)
  .action(async ({ ctx, parsedInput }) => {
    await withTx(ctx.actor, (tx) =>
      deleteBuyerPrice(tx, ctx.actor, parsedInput),
    );
    return { deleted: true as const };
  });
