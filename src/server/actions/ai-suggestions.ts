"use server";
/**
 * Server Action of the AI attribute suggestion (stretch S3, D17-B1; matrix: ai.suggestAttributes). The service is
 * `src/server/ai/suggestions.ts`, the contract `src/lib/schemas/ai-suggestion.ts`.
 *
 * Write only: asking for a suggestion. The suggestion itself is read in the page's Server Component
 * (`getAttributeSuggestion` inside `withTx(actor)`, rule 4) — the page polls with `router.refresh()` while it is
 * `pending`, like the CSV import.
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors? } }` (safe-action.ts): CONFLICT with reason
 * AI_DISABLED (AI is off — show no AI button), SUPPLIER_SUSPENDED, AI_RATE_LIMITED or AI_DAILY_CAP_REACHED (fill in by
 * hand); VALIDATION with `fieldErrors.categoryId` / `.description`; NOT_FOUND for an organization that is not a supplier.
 */
import { requestAttributeSuggestionSchema } from "@/lib/schemas/ai-suggestion";
import { requestAttributeSuggestion } from "@/server/ai/suggestions";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";

/** Asks for a suggestion for the form's category and description; answers `{ requestId }`. */
export const requestAttributeSuggestionAction = actorAction
  .inputSchema(requestAttributeSuggestionSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) =>
      requestAttributeSuggestion(tx, ctx.actor, parsedInput),
    ),
  );
