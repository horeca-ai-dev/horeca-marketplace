"use server";
/**
 * Server Actions of the contracts (D9-A3, D12-A3; the domain is D8-B4, `agreements.ts`; matrix: agreement.request /
 * .accept / .reject / .end).
 *
 * Thin wrappers with no business logic: validate (Zod, in `actorAction`), resolve the actor from the session,
 * open the transaction, call the domain function. The actor's organization is never in the input (rule 3): a
 * request names the SUPPLIER, a decision names the contract — whose side the actor is on is decided by the
 * domain and by RLS.
 *
 * Each action answers the `AgreementRecord` after the change. Errors reach the client as
 * `{ serverError: { code, message, reason? } }` (safe-action.ts): NOT_FOUND (a supplier that is not approved,
 * another organization's contract), FORBIDDEN (the wrong side; a member ending a contract), CONFLICT with
 * `AGREEMENT_ALREADY_OPEN` (a second request) or `AGREEMENT_STATE_INVALID` (already decided or ended).
 */
import {
  acceptAgreementSchema,
  endAgreementSchema,
  rejectAgreementSchema,
  requestAgreementSchema,
} from "@/lib/schemas/agreement";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import {
  acceptAgreement,
  endAgreement,
  rejectAgreement,
  requestAgreement,
} from "@/server/domain/agreements";

/** The buyer asks a supplier for a contract. */
export const requestAgreementAction = actorAction
  .inputSchema(requestAgreementSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => requestAgreement(tx, ctx.actor, parsedInput)),
  );

/** The supplier accepts a requested contract. */
export const acceptAgreementAction = actorAction
  .inputSchema(acceptAgreementSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => acceptAgreement(tx, ctx.actor, parsedInput)),
  );

/** The supplier rejects a requested contract. */
export const rejectAgreementAction = actorAction
  .inputSchema(rejectAgreementSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => rejectAgreement(tx, ctx.actor, parsedInput)),
  );

/** The owner of either side ends an active contract. */
export const endAgreementAction = actorAction
  .inputSchema(endAgreementSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => endAgreement(tx, ctx.actor, parsedInput)),
  );
