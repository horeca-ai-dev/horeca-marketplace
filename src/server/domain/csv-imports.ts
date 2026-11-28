/**
 * CSV import services (D6-B2a + D6-B2b; matrix: csvImport.upload / .confirm / .cancel / .view). The file is ALREADY in
 * the bucket when `createCsvImport` runs — the upload handler stores it first (an external call, never inside a
 * transaction, rule 11) and only then opens the transaction that calls this. The validation itself is the worker's
 * (`src/server/jobs/csv-import.ts`), which also calls `runCsvImport` here for the second phase. Not here: the screens.
 *
 * One import at a time per supplier is a DATABASE rule (partial unique index `csv_imports_one_active_uq`); the
 * service turns its violation into a 409 the supplier can read.
 *
 * **Stuck imports.** The worker login has only SELECT on `csv_imports` (APPLIED.md · D6-B2), so a status change can
 * only happen in the supplier's own context — which is why recovery lives here and runs when the supplier OPENS the
 * imports or STARTS a new one. An import that is still `uploaded` / `validating` 30 minutes after it was created, or
 * `importing` 30 minutes after `validated_at` (`confirmCsvImport` sets it to the moment the import starts), is marked
 * `failed`. A `validated` import waits for the supplier as long as it takes: they confirm or cancel.
 */
import { and, count, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CSV_STUCK_AFTER_MINUTES,
  MAX_REPORT_ISSUES,
  createCsvImportSchema,
  type CreateCsvImportInput,
  type CsvIssue,
} from "@/lib/schemas/csv-import";
import type { ParsedProductRow } from "@/server/csv/product-csv";
import { csvTranslator } from "@/server/csv/translator";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import { csvImports, products } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { getLogger } from "@/server/logger";
import { csvImportKey } from "@/server/storage/keys";
import type { Actor } from "./actor";
import { Conflict, NotFound, Validation } from "./errors";
import { assertCan } from "./policy";
import {
  assertActiveLeafCategory,
  assertSupplierNotSuspended,
  createProduct,
  setProductStatus,
  updateProduct,
} from "./products";
import { parseInput } from "./validation";

const log = getLogger("csv-imports");

export type CsvImportRecord = typeof csvImports.$inferSelect;

export type CsvImportPage = {
  items: CsvImportRecord[];
  total: number;
  page: number;
  pageSize: number;
};

const ACTIVE_UNIQUE = "csv_imports_one_active_uq";
const uuidSchema = z.uuid();

/**
 * Marks the supplier's own stuck imports `failed` (see the file header) and returns how many. A supplier's context
 * only: for anybody else it does nothing, because RLS would let no row through anyway.
 */
export async function recoverStuckImports(
  tx: Tx,
  actor: Actor,
): Promise<number> {
  if (actor.orgType !== "supplier") return 0;
  const stuck = await tx
    .update(csvImports)
    .set({
      status: "failed",
      errorMessage: csvTranslator()("file.timeout", {
        minutes: CSV_STUCK_AFTER_MINUTES,
      }),
      finishedAt: sql`now()`,
    })
    .where(
      and(
        eq(csvImports.supplierOrgId, actor.orgId),
        sql`(
          (${csvImports.status} IN ('uploaded', 'validating')
            AND ${csvImports.createdAt} < now() - make_interval(mins => ${CSV_STUCK_AFTER_MINUTES}))
          OR (${csvImports.status} = 'importing'
            AND coalesce(${csvImports.validatedAt}, ${csvImports.createdAt})
                < now() - make_interval(mins => ${CSV_STUCK_AFTER_MINUTES}))
        )`,
      ),
    )
    .returning({ id: csvImports.id });
  if (stuck.length > 0) {
    log.warn(
      { orgId: actor.orgId, imports: stuck.length },
      "stuck CSV imports marked failed",
    );
  }
  return stuck.length;
}

/**
 * Records one uploaded file as an import of the actor's organization (status `uploaded`) and enqueues its
 * validation. The category must be an active leaf; the supplier must not be suspended; a second active import is a 409.
 */
export async function createCsvImport(
  tx: Tx,
  actor: Actor,
  rawInput: CreateCsvImportInput,
): Promise<CsvImportRecord> {
  assertCan(actor, "csvImport.upload");
  const input = parseInput(createCsvImportSchema, rawInput);
  await assertSupplierNotSuspended(tx, actor);
  // A stuck import must not keep the supplier from starting a new one.
  await recoverStuckImports(tx, actor);
  await assertActiveLeafCategory(tx, input.categoryId);

  let created: CsvImportRecord;
  try {
    // Every column named explicitly — never spread input into an insert (rule 13).
    const [row] = await tx
      .insert(csvImports)
      .values({
        id: input.importId,
        supplierOrgId: actor.orgId,
        categoryId: input.categoryId,
        createdByUserId: actor.userId,
        fileKey: csvImportKey(input.importId),
        filename: input.filename,
        status: "uploaded",
      })
      .returning();
    created = row!;
  } catch (error) {
    if (isUniqueViolation(error, ACTIVE_UNIQUE)) {
      throw new Conflict(
        "You already have an import in progress. Wait for it to finish or cancel it.",
        { reason: "CSV_IMPORT_IN_PROGRESS" },
      );
    }
    throw error;
  }

  await enqueue(tx, "csv.import", { importId: created.id, phase: "validate" });
  return created;
}

/**
 * Cancels an import that has not started importing (`uploaded`, `validating`, `validated`). One that is already
 * `importing` runs in a single transaction and cannot be stopped halfway — the supplier waits, or the 30-minute
 * recovery ends it. Cancelling a cancelled import is fine; any other final state is a 409.
 */
export async function cancelCsvImport(
  tx: Tx,
  actor: Actor,
  importId: string,
): Promise<CsvImportRecord> {
  assertCan(actor, "csvImport.cancel");
  if (!uuidSchema.safeParse(importId).success) throw new NotFound();
  await assertSupplierNotSuspended(tx, actor);

  const [cancelled] = await tx
    .update(csvImports)
    .set({ status: "cancelled", finishedAt: sql`now()` })
    .where(
      and(
        eq(csvImports.id, importId),
        eq(csvImports.supplierOrgId, actor.orgId),
        inArray(csvImports.status, ["uploaded", "validating", "validated"]),
      ),
    )
    .returning();
  if (cancelled) return cancelled;

  const [current] = await tx
    .select()
    .from(csvImports)
    .where(
      and(
        eq(csvImports.id, importId),
        eq(csvImports.supplierOrgId, actor.orgId),
      ),
    );
  if (!current) throw new NotFound();
  if (current.status === "cancelled") return current;
  throw new Conflict("This import can no longer be cancelled.", {
    reason: "CSV_IMPORT_STATE_INVALID",
  });
}

/**
 * "Import N valid rows": a `validated` import with at least one valid row becomes `importing` and its import phase is
 * enqueued. `validated_at` is set to NOW — it is the clock of the 30-minute recovery for `importing` (the import
 * re-validates the file anyway). The guarded UPDATE is what makes a double click, or a Cancel at the same moment,
 * harmless: only one of them finds the import `validated`.
 */
export async function confirmCsvImport(
  tx: Tx,
  actor: Actor,
  importId: string,
): Promise<CsvImportRecord> {
  assertCan(actor, "csvImport.confirm");
  if (!uuidSchema.safeParse(importId).success) throw new NotFound();
  await assertSupplierNotSuspended(tx, actor);

  const [started] = await tx
    .update(csvImports)
    .set({ status: "importing", validatedAt: sql`now()` })
    .where(
      and(
        eq(csvImports.id, importId),
        eq(csvImports.supplierOrgId, actor.orgId),
        eq(csvImports.status, "validated"),
        gt(csvImports.validRows, 0),
      ),
    )
    .returning();
  if (!started) {
    const [current] = await tx
      .select({ status: csvImports.status, validRows: csvImports.validRows })
      .from(csvImports)
      .where(
        and(
          eq(csvImports.id, importId),
          eq(csvImports.supplierOrgId, actor.orgId),
        ),
      );
    if (!current) throw new NotFound();
    throw new Conflict(
      current.status === "validated"
        ? "The file has no valid rows to import."
        : "This import can no longer be confirmed.",
      { reason: "CSV_IMPORT_STATE_INVALID" },
    );
  }

  await enqueue(tx, "csv.import", { importId, phase: "import" });
  return started;
}

/** The import ended while it was running (recovered as stuck, or otherwise no longer `importing`): nothing may be kept. */
export class CsvImportNotActive extends Error {
  constructor() {
    super("The CSV import is no longer running.");
    this.name = "CsvImportNotActive";
  }
}

export type CsvImportRun = {
  importId: string;
  categoryId: string;
  /** Every data row of the file, valid or not (it becomes `total_rows`). */
  totalRows: number;
  /** The valid rows, in file order, as the reader just validated them. */
  rows: readonly ParsedProductRow[];
  /** What the same pass found wrong with the other rows. */
  issues: readonly CsvIssue[];
};

export type CsvImportRunResult = {
  created: number;
  updated: number;
  /** Valid rows that were NOT imported (an archived product, a product of another category, …), as report lines. */
  skipped: CsvIssue[];
};

/** Postgres allows 65,535 parameters in one statement; a SKU list never needs more than a fraction of that. */
const CHUNK = 1_000;
function* chunks<T>(items: readonly T[]): Generator<T[]> {
  for (let i = 0; i < items.length; i += CHUNK) yield items.slice(i, i + CHUNK);
}

/** A problem with ONE row (checked before any statement runs, so the transaction is still healthy). */
const isRowProblem = (error: unknown) =>
  error instanceof Validation ||
  (error instanceof Conflict && error.reason !== "SKU_TAKEN");

/**
 * The second phase of an import, as ONE transaction (a long transaction beats a half-done import — about 24 ms per new
 * and 36 ms per changed row, so 5,000 rows take a few minutes and the usual file takes seconds). For each valid row,
 * in file order:
 *   - a new SKU → `createProduct`; an existing one → `updateProduct` (the SAME services and rules as the product
 *     form, so the search sync that D7 adds to them applies to imports too);
 *   - an ARCHIVED product, or one in ANOTHER category, is not touched: the row goes to the report instead;
 *   - the status: a status the file names is applied through `setProductStatus` (draft ⇄ active); with none, a new
 *     product is a draft and an existing one KEEPS its status — importing a file with no status column must not switch
 *     live products off;
 *   - `products.csv_import_id` is set on every product the import wrote (the last import that touched it).
 * At the end, in the same transaction, the import becomes `completed` (counts, report), guarded by
 * `WHERE status = 'importing'`: if it was recovered or ended meanwhile, `CsvImportNotActive` rolls EVERYTHING back.
 *
 * A row-level `Validation` / `Conflict` is reported and the import goes on. Anything else (a database error, a
 * lost SKU race) aborts the whole import: nothing is kept, the job is retried, and the retry starts from the file.
 */
export async function runCsvImport(
  tx: Tx,
  actor: Actor,
  input: CsvImportRun,
): Promise<CsvImportRunResult> {
  assertCan(actor, "csvImport.confirm");
  await assertSupplierNotSuspended(tx, actor);
  const t = csvTranslator();

  const existing = new Map<
    string,
    { id: string; status: "draft" | "active" | "archived"; categoryId: string }
  >();
  for (const skus of chunks(input.rows.map((r) => r.product.sku))) {
    const found = await tx
      .select({
        id: products.id,
        sku: products.sku,
        status: products.status,
        categoryId: products.categoryId,
      })
      .from(products)
      .where(
        and(
          eq(products.supplierOrgId, actor.orgId),
          inArray(products.sku, skus),
        ),
      );
    for (const product of found) existing.set(product.sku, product);
  }

  let created = 0;
  let updated = 0;
  const skipped: CsvIssue[] = [];
  const touched: string[] = [];

  for (const { row, status: wanted, product } of input.rows) {
    const current = existing.get(product.sku);
    if (current?.status === "archived") {
      skipped.push({ row, column: "sku", message: t("row.archivedProduct") });
      continue;
    }
    if (current && current.categoryId !== input.categoryId) {
      skipped.push({ row, column: "sku", message: t("row.otherCategory") });
      continue;
    }

    let saved: { id: string };
    try {
      if (current) {
        const { sku, ...editable } = product;
        void sku; // the SKU never changes after creation
        saved = await updateProduct(tx, actor, current.id, editable);
      } else {
        saved = await createProduct(tx, actor, product);
      }
    } catch (error) {
      if (!isRowProblem(error)) throw error;
      skipped.push({ row, column: "", message: t("row.notImported") });
      continue;
    }
    if (current) updated += 1;
    else created += 1;
    touched.push(saved.id);

    const from = current?.status ?? "draft";
    const to = wanted ?? from;
    if (to !== from) {
      try {
        await setProductStatus(tx, actor, {
          productId: saved.id,
          event: to === "active" ? "activate" : "deactivate",
        });
      } catch (error) {
        if (!isRowProblem(error)) throw error;
        // The row's data is saved; only the status change did not go through.
        skipped.push({ row, column: "status", message: t("row.notImported") });
      }
    }
  }

  for (const ids of chunks(touched)) {
    await tx
      .update(products)
      .set({ csvImportId: input.importId })
      .where(
        and(eq(products.supplierOrgId, actor.orgId), inArray(products.id, ids)),
      );
  }

  const imported = created + updated;
  const report = [...input.issues, ...skipped]
    .sort((a, b) => a.row - b.row)
    .slice(0, MAX_REPORT_ISSUES);
  const done = await tx
    .update(csvImports)
    .set({
      status: "completed",
      createdCount: created,
      updatedCount: updated,
      totalRows: input.totalRows,
      validRows: imported,
      invalidRows: input.totalRows - imported,
      report,
      finishedAt: sql`now()`,
    })
    .where(
      and(
        eq(csvImports.id, input.importId),
        eq(csvImports.supplierOrgId, actor.orgId),
        eq(csvImports.status, "importing"),
      ),
    )
    .returning({ id: csvImports.id });
  if (done.length === 0) throw new CsvImportNotActive();

  log.info(
    {
      importId: input.importId,
      orgId: actor.orgId,
      created,
      updated,
      skipped: skipped.length,
    },
    "CSV import completed",
  );
  return { created, updated, skipped };
}

/** One import with its report: own for a supplier, any for the platform (support). Anything else is NotFound. */
export async function getCsvImport(
  tx: Tx,
  actor: Actor,
  importId: string,
): Promise<CsvImportRecord> {
  assertCan(actor, "csvImport.view");
  if (!uuidSchema.safeParse(importId).success) throw new NotFound();
  await recoverStuckImports(tx, actor);
  const rows = warnIfEmptyRead(
    log,
    actor,
    "csvImports.get",
    await tx.select().from(csvImports).where(eq(csvImports.id, importId)),
  );
  const [row] = rows;
  if (!row) throw new NotFound();
  return row;
}

/** The supplier's imports, newest first (the platform sees every supplier's). */
export async function listCsvImports(
  tx: Tx,
  actor: Actor,
  input: { page?: number; pageSize?: number } = {},
): Promise<CsvImportPage> {
  assertCan(actor, "csvImport.view");
  const { page, pageSize } = parseInput(
    z.strictObject({
      page: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(100).default(25),
    }),
    input,
  );
  await recoverStuckImports(tx, actor);
  const scope =
    actor.orgType === "supplier"
      ? eq(csvImports.supplierOrgId, actor.orgId)
      : undefined;

  const [total] = await tx.select({ n: count() }).from(csvImports).where(scope);
  const items = warnIfEmptyRead(
    log,
    actor,
    "csvImports.list",
    await tx
      .select()
      .from(csvImports)
      .where(scope)
      .orderBy(desc(csvImports.createdAt), desc(csvImports.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  );
  return { items: [...items], total: total?.n ?? 0, page, pageSize };
}

/** Postgres unique_violation (23505) on the given constraint; Drizzle wraps the driver error in `cause`. */
function isUniqueViolation(error: unknown, constraint: string): boolean {
  const cause = (
    error as { cause?: { code?: string; constraint?: string } } | null
  )?.cause;
  return cause?.code === "23505" && cause.constraint === constraint;
}
