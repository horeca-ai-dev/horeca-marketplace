"use server";
/**
 * Server Action of the admin's "Create supplier" (D16-B0 / D16-A0; the domain is `suppliers.ts`; matrix:
 * supplier.create — platform only).
 *
 * A thin wrapper with no business logic: validate (Zod, in `actorAction`), resolve the actor from the session, open the
 * transaction, call the domain function. It never calls Better Auth, so the admin's own session cookie is untouched.
 * Answers `CreatedSupplier`: show `setPasswordUrl` ONCE (never store or log it) and tell the admin to hand it to the
 * supplier; the same link also went to the owner's e-mail. Errors reach the client as `{ serverError: { code, message,
 * reason? } }` (safe-action.ts): NOT_FOUND (any non-platform actor), VALIDATION (the form's fields), CONFLICT with
 * `EMAIL_TAKEN` (on `owner.email`) or `TAX_ID_TAKEN` (on `company.taxId`).
 */
import { createSupplierSchema } from "@/lib/schemas/supplier";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import { createSupplier } from "@/server/domain/suppliers";

export const createSupplierAction = actorAction
  .inputSchema(createSupplierSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => createSupplier(tx, ctx.actor, parsedInput)),
  );
