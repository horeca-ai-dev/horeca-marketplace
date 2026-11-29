"use server";
/**
 * Server Actions of the supplier's CSV import screen (D8-B5; the domain is D6-B2b, `csv-imports.ts`).
 *
 * Writes only. The upload itself is a route handler (POST /api/csv-imports: a multipart file), and the screen reads
 * the imports in its Server Component (`listCsvImports` inside `withTx(actor)`, rule 4). An action contains no business
 * logic: validate (Zod, in `actorAction`), resolve the actor from the session, open the transaction, call the domain
 * function. The import must be the actor's own; the domain answers NotFound for anything else.
 *
 * Errors reach the client as `{ serverError: { code, message, reason? } }` (safe-action.ts): reason
 * CSV_IMPORT_STATE_INVALID on 409 when the import is no longer in a state that allows the action (a double click,
 * a cancel at the same moment, the worker moved on), SUPPLIER_SUSPENDED when the supplier was suspended meanwhile.
 */
import { z } from "zod";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import { cancelCsvImport, confirmCsvImport } from "@/server/domain/csv-imports";

const importInput = z.strictObject({ importId: z.uuid() });

/** "Uvezite N ispravnih redova": a `validated` import with valid rows starts importing. */
export const confirmCsvImportAction = actorAction
  .inputSchema(importInput)
  .action(async ({ ctx, parsedInput }) => {
    const started = await withTx(ctx.actor, (tx) =>
      confirmCsvImport(tx, ctx.actor, parsedInput.importId),
    );
    // Only what the screen needs — never the whole row (the file key stays on the server).
    return { id: started.id, status: started.status };
  });

/** Cancels an import that has not started importing yet. */
export const cancelCsvImportAction = actorAction
  .inputSchema(importInput)
  .action(async ({ ctx, parsedInput }) => {
    const cancelled = await withTx(ctx.actor, (tx) =>
      cancelCsvImport(tx, ctx.actor, parsedInput.importId),
    );
    return { id: cancelled.id, status: cancelled.status };
  });
