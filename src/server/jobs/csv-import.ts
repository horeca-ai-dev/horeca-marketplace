/**
 * The `csv.import` processor (D6-B2). This file is the `validate` phase; the `import` phase arrives with D6-B2b.
 *
 * It acts FOR the supplier. The payload is `{ importId, phase }` and nothing else (rule 11): the import row is read by
 * id, the actor is built from the row's organization and the user who uploaded the file and RE-CHECKED against the
 * `member` table (`loadActor`) — a user who has left the company starts nothing. Status changes go through
 * `withTx(actor)` as the app login, because the worker login may only read `csv_imports` (APPLIED.md · D6-B2).
 *
 * Validation, in this order — and why (rule 11: no storage call inside a transaction):
 *   1. read the row (short system transaction); gone, or not `uploaded` / `validating` → nothing to do
 *   2. claim it: `uploaded` → `validating` (the `WHERE status IN (…)` is what makes a cancelled import stay cancelled)
 *   3. facts about the category (attribute definitions, VAT rates) in a short transaction
 *   4. read the file from the bucket and validate it — no database, no transaction
 *   5. write the report: `validating` → `validated`, again guarded by the status
 *
 * A file that cannot be used (a `CsvFileError`, a missing file, a category that is gone) ends the import as `failed`
 * with a message for the supplier, and the job ends normally — a retry would fail the same way. Any other error throws
 * so pg-boss retries (`validating` is accepted again), and the last failed attempt marks the import `failed` too.
 * Running it twice is safe: validation changes nothing but this import's own row.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { buffer } from "node:stream/consumers";
import { CsvFileError, validateProductCsv } from "@/server/csv/product-csv";
import { csvTranslator } from "@/server/csv/translator";
import { loadActor } from "@/server/db/queries/actor";
import { csvImports } from "@/server/db/schema";
import { withSystemTx, withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { loadAttributeDefinitions } from "@/server/domain/categories";
import { Validation } from "@/server/domain/errors";
import {
  assertActiveLeafCategory,
  loadVatRatesBps,
} from "@/server/domain/products";
import { getLogger } from "@/server/logger";
import { storage } from "@/server/storage";
import type { Payload } from "./queues";

const log = getLogger("csv-import");

export type CsvImportOptions = {
  /** True on the last pg-boss attempt: a failure then ends the import as `failed` before it is rethrown. */
  isLastAttempt?: boolean;
};

export async function processCsvImport(
  data: Payload<"csv.import">,
  options: CsvImportOptions = {},
): Promise<void> {
  if (data.phase === "import") {
    // Nothing enqueues this phase before D6-B2b adds "confirm"; if one arrives it must not look like a success.
    throw new Error("The import phase of csv.import is not built yet.");
  }
  await validatePhase(data.importId, options);
}

async function validatePhase(
  importId: string,
  { isLastAttempt = false }: CsvImportOptions,
): Promise<void> {
  const [row] = await withSystemTx((tx) =>
    tx.select().from(csvImports).where(eq(csvImports.id, importId)),
  );
  if (!row) {
    log.warn({ importId }, "import row is gone; nothing to validate");
    return;
  }
  if (row.status !== "uploaded" && row.status !== "validating") return;

  const loaded = await loadActor(row.createdByUserId, row.supplierOrgId);
  if (!loaded || loaded.actor.orgType !== "supplier") {
    // Nobody may act for this import any more. Its row stays as it is; the 30-minute recovery ends it.
    log.warn({ importId }, "uploader is no longer a member; not validating");
    return;
  }
  const actor = loaded.actor;
  const t = csvTranslator();

  const claimed = await withTx(actor, (tx) =>
    tx
      .update(csvImports)
      .set({ status: "validating" })
      .where(
        and(
          eq(csvImports.id, importId),
          inArray(csvImports.status, ["uploaded", "validating"]),
        ),
      )
      .returning({ id: csvImports.id }),
  );
  if (claimed.length === 0) return; // cancelled (or recovered) in the meantime

  try {
    const facts = await withTx(actor, async (tx) => {
      try {
        await assertActiveLeafCategory(tx, row.categoryId);
      } catch (error) {
        if (error instanceof Validation) return null;
        throw error;
      }
      return {
        definitions: await loadAttributeDefinitions(tx, row.categoryId),
        vatRatesBps: await loadVatRatesBps(tx),
      };
    });
    if (!facts) {
      await finish(actor, importId, "failed", t("file.categoryGone"));
      return;
    }

    const object = await storage.get(row.fileKey);
    if (!object) {
      await finish(actor, importId, "failed", t("file.missing"));
      return;
    }
    const file = await buffer(object.body);

    const summary = await validateProductCsv(file, {
      categoryId: row.categoryId,
      definitions: facts.definitions,
      vatRatesBps: facts.vatRatesBps,
      t,
    });

    const written = await withTx(actor, (tx) =>
      tx
        .update(csvImports)
        .set({
          status: "validated",
          totalRows: summary.totalRows,
          validRows: summary.validRows,
          invalidRows: summary.invalidRows,
          report: summary.issues,
          validatedAt: sql`now()`,
        })
        .where(
          and(eq(csvImports.id, importId), eq(csvImports.status, "validating")),
        )
        .returning({ id: csvImports.id }),
    );
    log.info(
      {
        importId,
        totalRows: summary.totalRows,
        validRows: summary.validRows,
        invalidRows: summary.invalidRows,
        stillValidating: written.length === 1,
      },
      "CSV validated",
    );
  } catch (error) {
    if (error instanceof CsvFileError) {
      log.info({ importId }, "CSV file cannot be used; marked failed");
      await finish(actor, importId, "failed", error.message);
      return;
    }
    if (isLastAttempt) {
      log.error({ err: error, importId }, "last attempt failed; marked failed");
      await finish(actor, importId, "failed", t("file.failed")).catch(
        (markError: unknown) =>
          log.error({ err: markError, importId }, "could not mark failed"),
      );
    }
    throw error;
  }
}

/** Ends the import (`failed`), but only while it is still being validated — never over a cancel. */
function finish(
  actor: Actor,
  importId: string,
  status: "failed",
  errorMessage: string,
) {
  return withTx(actor, (tx) =>
    tx
      .update(csvImports)
      .set({ status, errorMessage, finishedAt: sql`now()` })
      .where(
        and(
          eq(csvImports.id, importId),
          inArray(csvImports.status, ["uploaded", "validating"]),
        ),
      ),
  );
}
