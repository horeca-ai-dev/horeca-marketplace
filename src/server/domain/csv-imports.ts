/**
 * CSV import services, first half (D6-B2a; matrix: csvImport.upload / .cancel / .view). The file is ALREADY in the
 * bucket when `createCsvImport` runs — the upload handler stores it first (an external call, never inside a
 * transaction, rule 11) and only then opens the transaction that calls this. Not here: the validation itself (the
 * worker, `src/server/jobs/csv-import.ts`), confirming and the upsert (D6-B2b), the screens.
 *
 * One import at a time per supplier is a DATABASE rule (partial unique index `csv_imports_one_active_uq`); the
 * service turns its violation into a 409 the supplier can read.
 *
 * **Stuck imports.** The worker login has only SELECT on `csv_imports` (APPLIED.md · D6-B2), so a status change can
 * only happen in the supplier's own context — which is why recovery lives here and runs when the supplier OPENS the
 * imports or STARTS a new one. An import that is still `uploaded` / `validating` 30 minutes after it was created, or
 * `importing` 30 minutes after its last validation (the import phase re-validates, so `validated_at` is when it
 * started), is marked `failed`. A `validated` import waits for the supplier as long as it takes: they confirm or cancel.
 */
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CSV_STUCK_AFTER_MINUTES,
  createCsvImportSchema,
  type CreateCsvImportInput,
} from "@/lib/schemas/csv-import";
import { csvTranslator } from "@/server/csv/translator";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import { csvImports } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { getLogger } from "@/server/logger";
import { csvImportKey } from "@/server/storage/keys";
import type { Actor } from "./actor";
import { Conflict, NotFound } from "./errors";
import { assertCan } from "./policy";
import {
  assertActiveLeafCategory,
  assertSupplierNotSuspended,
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
