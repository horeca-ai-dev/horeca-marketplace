/**
 * The `csv.import` processor (D6-B2): the `validate` phase (D6-B2a) and the `import` phase (D6-B2b).
 *
 * It acts FOR the supplier. The payload is `{ importId, phase }` and nothing else (rule 11): the import row is read by
 * id, the actor is built from the row's organization and the user who uploaded the file and RE-CHECKED against the
 * `member` table (`loadActor`) — a user who has left the company starts nothing. Status changes go through
 * `withTx(actor)` as the app login, because the worker login may only read `csv_imports` (APPLIED.md · D6-B2).
 *
 * validate — `uploaded` → `validating` → `validated` (or `failed`):
 *   1. read the row (short system transaction); gone, or not `uploaded` / `validating` → nothing to do
 *   2. claim it (`uploaded` → `validating`); the `WHERE status IN (…)` is what makes a cancelled import stay cancelled
 *   3. facts about the category (attribute definitions, VAT rates) in a short transaction
 *   4. read the file from the bucket and validate it — no database, no transaction (rule 11)
 *   5. write the report: `validating` → `validated`, again guarded by the status
 *
 * import — `importing` → `completed` (or `failed`); `confirmCsvImport` already moved it to `importing`:
 *   1. the same row / actor / facts / file steps, then the SAME reader validates the file again — against the category
 *      as it is NOW, because attributes may have changed since the supplier looked at the report (decision 10.7)
 *   2. ONE transaction (`runCsvImport`): upsert the valid rows through the product services and complete the import.
 *      If the import was recovered as stuck meanwhile, the transaction is rolled back and nothing is kept.
 *
 * A file that cannot be used (a `CsvFileError`, a missing file, a category that is gone, a suspended supplier) ends the
 * import as `failed` with a message for the supplier, and the job ends normally — a retry would fail the same way. Any
 * other error throws so pg-boss retries (a retry starts from the file again: the import transaction left nothing
 * behind), and the last failed attempt marks the import `failed` too. Running a phase twice is safe.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { buffer } from "node:stream/consumers";
import type { CsvIssue } from "@/lib/schemas/csv-import";
import {
  CsvFileError,
  readProductCsv,
  validateProductCsv,
  type ParsedProductRow,
  type ProductCsvContext,
} from "@/server/csv/product-csv";
import { csvTranslator } from "@/server/csv/translator";
import { loadActor } from "@/server/db/queries/actor";
import { csvImports } from "@/server/db/schema";
import { withSystemTx, withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { loadAttributeDefinitions } from "@/server/domain/categories";
import { CsvImportNotActive, runCsvImport } from "@/server/domain/csv-imports";
import { Conflict, Validation } from "@/server/domain/errors";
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

type ImportRow = typeof csvImports.$inferSelect;
type Status = ImportRow["status"];
type Opened = { row: ImportRow; actor: Actor };

export async function processCsvImport(
  data: Payload<"csv.import">,
  options: CsvImportOptions = {},
): Promise<void> {
  if (data.phase === "validate") {
    await validatePhase(data.importId, options);
  } else {
    await importPhase(data.importId, options);
  }
}

// ───────────────────────── shared steps ─────────────────────────

/** The import row and the actor behind it — or null when there is nothing (left) to do. */
async function openImport(
  importId: string,
  statuses: readonly Status[],
): Promise<Opened | null> {
  const [row] = await withSystemTx((tx) =>
    tx.select().from(csvImports).where(eq(csvImports.id, importId)),
  );
  if (!row) {
    log.warn({ importId }, "import row is gone; nothing to do");
    return null;
  }
  if (!statuses.includes(row.status)) return null;

  const loaded = await loadActor(row.createdByUserId, row.supplierOrgId);
  if (!loaded || loaded.actor.orgType !== "supplier") {
    // Nobody may act for this import any more. Its row stays as it is; the 30-minute recovery ends it.
    log.warn({ importId }, "uploader is no longer a member; not processing");
    return null;
  }
  return { row, actor: loaded.actor };
}

/** The category's attribute definitions and the VAT rates — or null when the category can no longer take products. */
async function loadFacts(actor: Actor, row: ImportRow) {
  return withTx(actor, async (tx) => {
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
}

/** The stored file, or null when it is not in the bucket any more. */
async function readFile(row: ImportRow): Promise<Buffer | null> {
  const object = await storage.get(row.fileKey);
  return object ? buffer(object.body) : null;
}

/** Ends the import as `failed`, but only from the given statuses — never over a cancel or a completion. */
function fail(
  actor: Actor,
  importId: string,
  from: readonly Status[],
  errorMessage: string,
) {
  return withTx(actor, (tx) =>
    tx
      .update(csvImports)
      .set({ status: "failed", errorMessage, finishedAt: sql`now()` })
      .where(
        and(eq(csvImports.id, importId), inArray(csvImports.status, from)),
      ),
  );
}

// ───────────────────────── validate ─────────────────────────

async function validatePhase(
  importId: string,
  { isLastAttempt = false }: CsvImportOptions,
): Promise<void> {
  const opened = await openImport(importId, ["uploaded", "validating"]);
  if (!opened) return;
  const { row, actor } = opened;
  const t = csvTranslator();
  const active = ["uploaded", "validating"] as const;

  const claimed = await withTx(actor, (tx) =>
    tx
      .update(csvImports)
      .set({ status: "validating" })
      .where(
        and(eq(csvImports.id, importId), inArray(csvImports.status, active)),
      )
      .returning({ id: csvImports.id }),
  );
  if (claimed.length === 0) return; // cancelled (or recovered) in the meantime

  try {
    const facts = await loadFacts(actor, row);
    if (!facts) {
      await fail(actor, importId, active, t("file.categoryGone"));
      return;
    }
    const file = await readFile(row);
    if (!file) {
      await fail(actor, importId, active, t("file.missing"));
      return;
    }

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
      await fail(actor, importId, active, error.message);
      return;
    }
    if (isLastAttempt) {
      log.error({ err: error, importId }, "last attempt failed; marked failed");
      await fail(actor, importId, active, t("file.failed")).catch(
        (markError: unknown) =>
          log.error({ err: markError, importId }, "could not mark failed"),
      );
    }
    throw error;
  }
}

// ───────────────────────── import ─────────────────────────

async function importPhase(
  importId: string,
  { isLastAttempt = false }: CsvImportOptions,
): Promise<void> {
  const opened = await openImport(importId, ["importing"]);
  if (!opened) return; // completed, cancelled, failed, or never confirmed: nothing to do
  const { row, actor } = opened;
  const t = csvTranslator();
  const running = ["importing"] as const;

  try {
    const facts = await loadFacts(actor, row);
    if (!facts) {
      await fail(actor, importId, running, t("file.categoryGone"));
      return;
    }
    const file = await readFile(row);
    if (!file) {
      await fail(actor, importId, running, t("file.missing"));
      return;
    }

    // The same reader as the validation, over the category as it is now.
    const context: ProductCsvContext = {
      categoryId: row.categoryId,
      definitions: facts.definitions,
      vatRatesBps: facts.vatRatesBps,
      t,
    };
    const rows: ParsedProductRow[] = [];
    const issues: CsvIssue[] = [];
    let totalRows = 0;
    for await (const result of readProductCsv(file, context)) {
      totalRows += 1;
      if (result.ok) rows.push(result.value);
      else issues.push(...result.issues);
    }

    await withTx(actor, (tx) =>
      runCsvImport(tx, actor, {
        importId,
        categoryId: row.categoryId,
        totalRows,
        rows,
        issues,
      }),
    );
  } catch (error) {
    if (error instanceof CsvImportNotActive) {
      log.warn({ importId }, "import ended while it was running; nothing kept");
      return;
    }
    if (error instanceof CsvFileError) {
      log.info({ importId }, "CSV file cannot be used; marked failed");
      await fail(actor, importId, running, error.message);
      return;
    }
    if (error instanceof Conflict && error.reason === "SUPPLIER_SUSPENDED") {
      await fail(actor, importId, running, t("file.suspended"));
      return;
    }
    if (isLastAttempt) {
      log.error({ err: error, importId }, "last attempt failed; marked failed");
      await fail(actor, importId, running, t("file.failed")).catch(
        (markError: unknown) =>
          log.error({ err: markError, importId }, "could not mark failed"),
      );
    }
    throw error;
  }
}
