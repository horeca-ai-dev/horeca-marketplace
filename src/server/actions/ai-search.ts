"use server";
/**
 * Server Action of the AI natural-language search (stretch S4, D18-B1; matrix: search.naturalLanguage). The service
 * is `src/server/ai/search.ts`, the contract `src/lib/schemas/ai-search.ts`.
 *
 * Write only: asking for an interpretation. The interpretation itself is read in the catalogue page's Server
 * Component (`getSearchInterpretation` inside `withTx(actor)`, rule 4) — the page polls with `router.refresh()` while
 * it is `pending`, like the AI attribute suggestion.
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors? } }` (safe-action.ts). For the search EVERY
 * error means the same: stay on the plain search for the query — CONFLICT with reason AI_DISABLED (AI is off — show no
 * AI mode), AI_RATE_LIMITED or AI_DAILY_CAP_REACHED; VALIDATION with `fieldErrors.query`.
 */
import { interpretSearchSchema } from "@/lib/schemas/ai-search";
import { interpretSearch } from "@/server/ai/search";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";

/** Asks for an interpretation of the query; answers `{ requestId }`. */
export const interpretSearchAction = actorAction
  .inputSchema(interpretSearchSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => interpretSearch(tx, ctx.actor, parsedInput)),
  );
