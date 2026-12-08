/**
 * Seeds the category tree and the attribute definitions (D3-B2). The seed entry point (D3-B1) calls it.
 *
 * Runs as `horeca_owner` (reference data is not created by a user — APPLIED.md "D3-B1 · seed"). It only
 * **adds what is missing and never overwrites**: running it again changes nothing, and a name the admin
 * edited later survives a re-seed. Takes a transaction handle, like every function that touches data.
 *
 * One exception to "never overwrites" (decision 016): a category that still has the name or the position an
 * EARLIER seed gave it (`PREVIOUS_SEED`) gets today's. Only while the old value is still there — so an edited name
 * stays, a second run changes nothing, and on an empty database there is nothing to change. The search documents
 * carry the category names: after a run that renamed something, rebuild the index (`node dist/search-reindex.mjs`).
 */
import { and, eq, sql } from "drizzle-orm";
import { categories, categoryAttributes } from "../schema";
import type { Tx } from "../tx";
import { flattenCategories, PREVIOUS_SEED } from "./catalogue-data";

export type CatalogueSeedResult = {
  categoriesInserted: number;
  attributesInserted: number;
  /** Categories that still had an earlier seed's name / position and got today's (decision 016). */
  categoriesRenamed: number;
  categoriesReordered: number;
};

export async function seedCatalogue(tx: Tx): Promise<CatalogueSeedResult> {
  const idByPath = new Map<string, string>();
  let categoriesInserted = 0;
  let attributesInserted = 0;
  let categoriesRenamed = 0;
  let categoriesReordered = 0;
  const previousByPath = new Map(PREVIOUS_SEED.map((p) => [p.path, p]));

  for (const c of flattenCategories()) {
    const parentId = c.parentPath ? idByPath.get(c.parentPath) : null;
    if (c.parentPath && !parentId) {
      throw new Error(`Seed order broken: parent of ${c.path} not inserted`);
    }

    // Before the insert, so a row this run creates is never counted as changed.
    const previous = previousByPath.get(c.path);
    const atPath = sql`${categories.path} = ${c.path}::ltree`;
    if (previous?.name !== undefined && previous.name !== c.name) {
      const renamed = await tx
        .update(categories)
        .set({ name: c.name, updatedAt: new Date() })
        .where(and(atPath, eq(categories.name, previous.name)))
        .returning({ id: categories.id });
      categoriesRenamed += renamed.length;
    }
    if (previous?.position !== undefined && previous.position !== c.position) {
      const moved = await tx
        .update(categories)
        .set({ position: c.position, updatedAt: new Date() })
        .where(and(atPath, eq(categories.position, previous.position)))
        .returning({ id: categories.id });
      categoriesReordered += moved.length;
    }

    const inserted = await tx
      .insert(categories)
      .values({
        parentId: parentId ?? null,
        path: c.path,
        slug: c.slug,
        name: c.name,
        depth: c.depth,
        position: c.position,
      })
      .onConflictDoNothing()
      .returning({ id: categories.id });
    categoriesInserted += inserted.length;

    // Existing or new — either way we need its id for the children and the attributes.
    const [row] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(atPath);
    if (!row) throw new Error(`Category ${c.path} missing after insert`);
    idByPath.set(c.path, row.id);

    for (const [index, a] of c.attributes.entries()) {
      const [existing] = await tx
        .select({ id: categoryAttributes.id })
        .from(categoryAttributes)
        .where(
          and(
            eq(categoryAttributes.categoryId, row.id),
            eq(categoryAttributes.key, a.key),
          ),
        );
      if (existing) continue;
      await tx.insert(categoryAttributes).values({
        categoryId: row.id,
        key: a.key,
        label: a.label,
        type: a.type,
        unit: a.unit ?? null,
        required: a.required,
        filterable: a.filterable,
        sortable: a.sortable,
        options: a.options ?? null,
        minValue: a.min === undefined ? null : String(a.min),
        maxValue: a.max === undefined ? null : String(a.max),
        position: index,
      });
      attributesInserted += 1;
    }
  }

  return {
    categoriesInserted,
    attributesInserted,
    categoriesRenamed,
    categoriesReordered,
  };
}
