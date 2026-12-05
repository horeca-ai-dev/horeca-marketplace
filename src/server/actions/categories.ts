"use server";
/**
 * Server Actions of the admin's category management (D14-A3; the domain is `categories.ts`; matrix:
 * category.create / .update / .deactivate / .reactivate — platform only).
 *
 * Thin wrappers with no business logic: validate (Zod, in `actorAction`), resolve the actor from the session,
 * open the transaction, call the domain function. Each answers the `CategorySummary` after the change. Errors reach
 * the client as `{ serverError: { code, message, reason? } }` (safe-action.ts): NOT_FOUND (an unknown category or
 * parent; any non-platform actor), VALIDATION (a name shorter than 2 or longer than 80 characters; a fourth level,
 * on `parentId`), CONFLICT with `CATEGORY_HAS_PRODUCTS`, `CATEGORY_NAME_TAKEN` or `CATEGORY_INACTIVE`.
 */
import {
  categoryRefSchema,
  createCategorySchema,
  renameCategorySchema,
} from "@/lib/schemas/category";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import {
  createCategory,
  deactivateCategory,
  reactivateCategory,
  renameCategory,
} from "@/server/domain/categories";

/** A new root or sub-category, last among its siblings. */
export const createCategoryAction = actorAction
  .inputSchema(createCategorySchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => createCategory(tx, ctx.actor, parsedInput)),
  );

/** A new name (slug and path stay). */
export const renameCategoryAction = actorAction
  .inputSchema(renameCategorySchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => renameCategory(tx, ctx.actor, parsedInput)),
  );

/** Hide the category and its subtree (its products stay orderable). */
export const deactivateCategoryAction = actorAction
  .inputSchema(categoryRefSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => deactivateCategory(tx, ctx.actor, parsedInput)),
  );

/** Show it again. */
export const reactivateCategoryAction = actorAction
  .inputSchema(categoryRefSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => reactivateCategory(tx, ctx.actor, parsedInput)),
  );
