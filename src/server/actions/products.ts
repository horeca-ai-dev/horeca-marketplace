"use server";
/**
 * Server Actions of the supplier's product pages (D6-A1; the domain is D5-B3a, `products.ts`).
 *
 * Writes only — the list is a Server Component calling `listProducts` inside `withTx(actor)` (rule 4). An
 * action contains no business logic: validate (Zod, in `actorAction`), resolve the actor from the session,
 * open the transaction, call the domain function. The product must be the actor's own; the domain answers
 * NotFound for anything else.
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors?, reason? } }` (safe-action.ts):
 * reason SUPPLIER_SUSPENDED / PRODUCT_STATUS_INVALID on 409, `attributes.*` field errors on 422 when a
 * product is activated without its required attributes.
 */
import { setProductStatusSchema } from "@/lib/schemas/product";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import { setProductStatus } from "@/server/domain/products";

export const setProductStatusAction = actorAction
  .inputSchema(setProductStatusSchema)
  .action(async ({ ctx, parsedInput }) => {
    const product = await withTx(ctx.actor, (tx) =>
      setProductStatus(tx, ctx.actor, parsedInput),
    );
    // Only what the table needs — never the whole row (no internal columns to the client).
    return { id: product.id, status: product.status };
  });
