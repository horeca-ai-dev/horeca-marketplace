/**
 * Postgres → Meilisearch (D7-B1). Runs as `horeca_worker` (withSystemTx): the worker's sync jobs (D7-B1b) and
 * `pnpm search:reindex`. Never called inside a web request or a transaction (rule 11).
 *
 * VISIBLE = active product of an approved supplier — what every buyer may see (the "other organizations" branch of
 * RLS `products_read`). Only visible products are in the index (rule 12); a product that stops being visible is
 * removed. Both operations re-read the current state from Postgres, so they are idempotent and the last run wins.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  categories,
  categoryAttributes,
  orgProfiles,
  productStock,
  products,
} from "@/server/db/schema";
import { withSystemTx, type Tx } from "@/server/db/tx";
import { ancestorsOf } from "@/server/domain/category-tree";
import { stockBadgeOf } from "@/server/domain/stock";
import { searchClient, waitOk } from "./client";
import {
  PRODUCTS_INDEX,
  productIndexSettings,
  toProductDocument,
  type IndexedDefinition,
  type ProductDocument,
} from "./document";

const BATCH = 500;
const ID_PAGE = 1000;

export type SearchOptions = {
  /** The index to write; tests use their own. */
  index?: string;
};

const indexOf = (options: SearchOptions) =>
  searchClient().index<ProductDocument>(options.index ?? PRODUCTS_INDEX);

const visible = and(
  eq(products.status, "active"),
  eq(orgProfiles.type, "supplier"),
  eq(orgProfiles.status, "approved"),
);

async function loadDefinitions(
  tx: Tx,
): Promise<(IndexedDefinition & { categoryId: string })[]> {
  return tx
    .select({
      categoryId: categoryAttributes.categoryId,
      key: categoryAttributes.key,
      filterable: categoryAttributes.filterable,
      sortable: categoryAttributes.sortable,
      isActive: categoryAttributes.isActive,
    })
    .from(categoryAttributes);
}

/** The documents of those of `productIds` that are visible (the rest are simply not returned). */
export async function loadVisibleDocuments(
  tx: Tx,
  productIds: readonly string[],
): Promise<ProductDocument[]> {
  if (productIds.length === 0) return [];
  const rows = await tx
    .select({
      id: products.id,
      supplierOrgId: products.supplierOrgId,
      supplierName: orgProfiles.legalName,
      categoryId: products.categoryId,
      name: products.name,
      brand: products.brand,
      sku: products.sku,
      gtin: products.gtin,
      mpn: products.mpn,
      description: products.description,
      basePriceCents: products.basePriceCents,
      unit: products.unit,
      createdAt: products.createdAt,
      attributes: products.attributes,
    })
    .from(products)
    .innerJoin(
      orgProfiles,
      eq(orgProfiles.organizationId, products.supplierOrgId),
    )
    .where(and(visible, inArray(products.id, [...productIds])));
  if (rows.length === 0) return [];

  // Categories and definitions are small reference tables: read them whole.
  const categoryRows = await tx
    .select({
      id: categories.id,
      parentId: categories.parentId,
      slug: categories.slug,
      name: categories.name,
      depth: categories.depth,
      position: categories.position,
      isActive: categories.isActive,
    })
    .from(categories);
  const definitions = await loadDefinitions(tx);
  const stockRows = await tx
    .select({
      productId: productStock.productId,
      status: productStock.status,
      availableQty: productStock.availableQty,
    })
    .from(productStock)
    .where(
      inArray(
        productStock.productId,
        rows.map((r) => r.id),
      ),
    );
  const stockOf = new Map(stockRows.map((s) => [s.productId, s]));

  return rows.map((row) => {
    const category = categoryRows.find((c) => c.id === row.categoryId);
    const ancestors = category ? ancestorsOf(categoryRows, category.id) : null;
    if (!category || !ancestors) {
      throw new Error(`Product ${row.id} has a category with a broken path`);
    }
    const path = [...ancestors, category];
    const pathIds = new Set(path.map((c) => c.id));
    return toProductDocument(
      {
        ...row,
        categoryPath: path.map(({ id, name }) => ({ id, name })),
        stock: stockBadgeOf(stockOf.get(row.id)),
      },
      definitions.filter((d) => pathIds.has(d.categoryId)),
    );
  });
}

/** Applies the index settings computed from the current attribute definitions (creates the index if needed). */
export async function applyProductIndexSettings(
  options: SearchOptions = {},
): Promise<void> {
  const definitions = await withSystemTx(loadDefinitions);
  // Changing filterable / sortable attributes makes Meilisearch re-index: allow it time.
  await waitOk(
    indexOf(options).updateSettings(productIndexSettings(definitions)),
    120_000,
  );
}

// Per process and index: the settings are applied before the first sync (a failure is retried next time).
const settingsApplied = new Map<string, Promise<void>>();

/** `applyProductIndexSettings` once per process for this index (the worker's sync jobs). */
export function ensureProductIndexSettings(
  options: SearchOptions = {},
): Promise<void> {
  const uid = options.index ?? PRODUCTS_INDEX;
  let pending = settingsApplied.get(uid);
  if (!pending) {
    pending = applyProductIndexSettings(options).catch((error: unknown) => {
      settingsApplied.delete(uid);
      throw error;
    });
    settingsApplied.set(uid, pending);
  }
  return pending;
}

/**
 * Brings the given products in the index up to date: visible ones are added or replaced (the whole document, so a
 * value that was removed in Postgres disappears), the others are removed. Unknown ids are removed too (harmless).
 * Works in batches, so all products of a large supplier fit.
 */
export async function syncProducts(
  productIds: readonly string[],
  options: SearchOptions = {},
): Promise<{ indexed: number; removed: number }> {
  const ids = [...new Set(productIds)];
  const index = indexOf(options);
  let indexed = 0;
  let removed = 0;

  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const documents = await withSystemTx((tx) =>
      loadVisibleDocuments(tx, chunk),
    );
    const shown = new Set(documents.map((d) => d.id));
    const hidden = chunk.filter((id) => !shown.has(id));

    if (documents.length > 0) {
      await waitOk(index.addDocuments(documents, { primaryKey: "id" }));
    }
    if (hidden.length > 0) await waitOk(index.deleteDocuments(hidden));
    indexed += documents.length;
    removed += hidden.length;
  }
  return { indexed, removed };
}

/**
 * Rebuilds the index from Postgres (`pnpm search:reindex`): settings, every visible product in batches, then removes
 * every document that is no longer visible. Search keeps working while it runs (no empty index in between).
 */
export async function reindexProducts(
  options: SearchOptions = {},
): Promise<{ indexed: number; removed: number }> {
  await applyProductIndexSettings(options);
  const index = indexOf(options);

  const visibleIds = (
    await withSystemTx((tx) =>
      tx
        .select({ id: products.id })
        .from(products)
        .innerJoin(
          orgProfiles,
          eq(orgProfiles.organizationId, products.supplierOrgId),
        )
        .where(visible)
        .orderBy(asc(products.id)),
    )
  ).map((row) => row.id);

  let indexed = 0;
  for (let i = 0; i < visibleIds.length; i += BATCH) {
    const chunk = visibleIds.slice(i, i + BATCH);
    const documents = await withSystemTx((tx) =>
      loadVisibleDocuments(tx, chunk),
    );
    if (documents.length > 0) {
      await waitOk(index.addDocuments(documents, { primaryKey: "id" }));
    }
    indexed += documents.length;
  }

  const pruned = await pruneIndex(new Set(visibleIds), options);
  return { indexed: indexed + pruned.indexed, removed: pruned.removed };
}

/**
 * The last step of a reindex: every document in the index whose id is not in `keep` (the products that were visible
 * when the reindex started) goes through `syncProducts`, which asks Postgres again. A product that was not visible
 * then is removed; one that BECAME visible while the reindex ran (its own sync job may already have added it) stays.
 */
export async function pruneIndex(
  keep: ReadonlySet<string>,
  options: SearchOptions = {},
): Promise<{ indexed: number; removed: number }> {
  const index = indexOf(options);
  const unknown: string[] = [];
  for (let offset = 0; ; offset += ID_PAGE) {
    const page = await index.getDocuments({
      fields: ["id"],
      limit: ID_PAGE,
      offset,
    });
    for (const doc of page.results) if (!keep.has(doc.id)) unknown.push(doc.id);
    if (page.results.length < ID_PAGE) break;
  }
  if (unknown.length === 0) return { indexed: 0, removed: 0 };
  return syncProducts(unknown, options);
}
