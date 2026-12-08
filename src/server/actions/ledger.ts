"use server";
/**
 * Server Actions of the admin's commission & ledgers screens (D11-A2; the services are D11-B1,
 * `src/server/domain/ledger.ts`; contract `src/lib/schemas/ledger.ts`; matrix: ledger.recordPayout /
 * .recordAdjustment / .recordCommissionPayment, settings.update — the platform only).
 *
 * Thin wrappers with no business logic: validate (Zod, in `actorAction` — the service's own schema), resolve the
 * actor from the session, open the transaction, call the domain function. `supplierId` names WHICH supplier the
 * platform records an entry for; it is never the actor's organization (rule 3) — who may do it is decided by the
 * domain (`assertCan`) and by RLS, and an id that is not a supplier is NotFound.
 *
 * Amounts arrive as integer cents and the rate as integer basis points: the forms turn the typed text into
 * integers before they call (src/lib/ledger/ledger-form.ts), and Zod refuses anything else here.
 *
 * The three record actions answer `{ balanceCents }` — the supplier's balance after the entry; the page is read
 * again for everything else. `setDefaultCommissionRateAction` answers `{ rateBps }`. Errors reach the client as
 * `{ serverError: { code, message, reason? } }` (safe-action.ts): NOT_FOUND (not a supplier; a buyer or a supplier
 * calling), CONFLICT with `PAYOUT_EXCEEDS_BALANCE` (a payout above the supplier's balance at that moment) or
 * `COMMISSION_PAYMENT_EXCEEDS_DEBT` (a commission payment above what the supplier owes at that moment).
 */
import {
  recordAdjustmentSchema,
  recordCommissionPaymentSchema,
  recordPayoutSchema,
  setDefaultCommissionRateSchema,
} from "@/lib/schemas/ledger";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import {
  recordAdjustment,
  recordCommissionPayment,
  recordPayout,
  setDefaultCommissionRate,
} from "@/server/domain/ledger";

/** The platform paid a supplier (no real money): `payout` −amount. */
export const recordPayoutAction = actorAction
  .inputSchema(recordPayoutSchema)
  .action(async ({ ctx, parsedInput }) => {
    const { balanceCents } = await withTx(ctx.actor, (tx) =>
      recordPayout(tx, ctx.actor, parsedInput),
    );
    return { balanceCents };
  });

/** A correction with a reason: `adjustment` ±amount (+ = the platform owes the supplier more). */
export const recordAdjustmentAction = actorAction
  .inputSchema(recordAdjustmentSchema)
  .action(async ({ ctx, parsedInput }) => {
    const { balanceCents } = await withTx(ctx.actor, (tx) =>
      recordAdjustment(tx, ctx.actor, parsedInput),
    );
    return { balanceCents };
  });

/** A supplier paid (part of) the commission it owes: `commission_payment` +amount. */
export const recordCommissionPaymentAction = actorAction
  .inputSchema(recordCommissionPaymentSchema)
  .action(async ({ ctx, parsedInput }) => {
    const { balanceCents } = await withTx(ctx.actor, (tx) =>
      recordCommissionPayment(tx, ctx.actor, parsedInput),
    );
    return { balanceCents };
  });

/** The default commission rate, for orders placed after the change. */
export const setDefaultCommissionRateAction = actorAction
  .inputSchema(setDefaultCommissionRateSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) =>
      setDefaultCommissionRate(tx, ctx.actor, parsedInput),
    ),
  );
