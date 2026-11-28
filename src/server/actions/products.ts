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
 * product is activated without its required attributes. The product form (D6-A2) adds: reason SKU_TAKEN on
 * create, and field errors (`categoryId`, `vatRateBps`, `attributes.<key>`) from the checks only the domain
 * can do against the database.
 */
import { z } from "zod";
import {
  createProductSchema,
  setProductStatusSchema,
  updateProductSchema,
} from "@/lib/schemas/product";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import {
  createProduct,
  setProductStatus,
  updateProduct,
} from "@/server/domain/products";

export const setProductStatusAction = actorAction
  .inputSchema(setProductStatusSchema)
  .action(async ({ ctx, parsedInput }) => {
    const product = await withTx(ctx.actor, (tx) =>
      setProductStatus(tx, ctx.actor, parsedInput),
    );
    // Only what the table needs — never the whole row (no internal columns to the client).
    return { id: product.id, status: product.status };
  });

/** Creates a draft. Returns the id only: the form then opens the product's edit page (images live there). */
export const createProductAction = actorAction
  .inputSchema(createProductSchema)
  .action(async ({ ctx, parsedInput }) => {
    const product = await withTx(ctx.actor, (tx) =>
      createProduct(tx, ctx.actor, parsedInput),
    );
    return { id: product.id };
  });

/**
 * Replaces the editable fields of an own product. `productId` only says WHICH of the actor's products —
 * the domain answers NotFound for anybody else's (rule 3: the organization is never in the input).
 */
export const updateProductAction = actorAction
  .inputSchema(
    z.strictObject({ productId: z.uuid(), product: updateProductSchema }),
  )
  .action(async ({ ctx, parsedInput }) => {
    const updated = await withTx(ctx.actor, (tx) =>
      updateProduct(tx, ctx.actor, parsedInput.productId, parsedInput.product),
    );
    return { id: updated.id };
  });
