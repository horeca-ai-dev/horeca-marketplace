/**
 * What the two CSV downloads need from the database (D6-B2c; matrix: csvImport.upload for the template,
 * csvImport.view for the error export). Read-only. The file itself lives in the bucket and is read by the download
 * handler OUTSIDE the transaction (rule 11), which then builds the CSV with `src/server/csv/`.
 *
 *   - the template of a category: only for an ACTIVE LEAF category (the only kind a CSV can hold products of); another
 *     kind, or an unknown id, is NotFound — a download link has no field to put a 422 on
 *   - the error export of an import: only for an import that was validated at some point and had rows with errors.
 *     Another supplier's import is NotFound (RLS and the scoped read in `getCsvImport`).
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { templateColumns } from "@/server/csv/template";
import { categories } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { loadAttributeDefinitions } from "./categories";
import { getCsvImport, type CsvImportRecord } from "./csv-imports";
import { Conflict, NotFound } from "./errors";
import { assertCan } from "./policy";
import { loadVatRatesBps } from "./products";
import type { AttributeDefinition } from "./attributes";

const uuidSchema = z.uuid();

export type CsvTemplate = {
  /** The category's slug (ASCII), for the file name. */
  slug: string;
  columns: string[];
};

export async function getCsvTemplate(
  tx: Tx,
  actor: Actor,
  categoryId: string,
): Promise<CsvTemplate> {
  assertCan(actor, "csvImport.upload");
  if (!uuidSchema.safeParse(categoryId).success) throw new NotFound();

  const [category] = await tx
    .select({ slug: categories.slug, isActive: categories.isActive })
    .from(categories)
    .where(eq(categories.id, categoryId));
  if (!category?.isActive) throw new NotFound();
  const [child] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.parentId, categoryId))
    .limit(1);
  if (child) throw new NotFound();

  const definitions = await loadAttributeDefinitions(tx, categoryId);
  return { slug: category.slug, columns: templateColumns(definitions) };
}

export type CsvImportExportFacts = {
  csvImport: CsvImportRecord;
  definitions: AttributeDefinition[];
  vatRatesBps: number[];
};

export async function getCsvImportForExport(
  tx: Tx,
  actor: Actor,
  importId: string,
): Promise<CsvImportExportFacts> {
  assertCan(actor, "csvImport.view");
  const csvImport = await getCsvImport(tx, actor, importId);
  if (csvImport.totalRows === 0 || csvImport.invalidRows === 0) {
    throw new Conflict("This import has no rows with errors to download.", {
      reason: "CSV_IMPORT_STATE_INVALID",
    });
  }
  return {
    csvImport,
    definitions: await loadAttributeDefinitions(tx, csvImport.categoryId),
    vatRatesBps: await loadVatRatesBps(tx),
  };
}
