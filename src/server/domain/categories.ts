/**
 * Category services (D5-B2; matrix: category.view): the tree, one category with its breadcrumb and EFFECTIVE
 * attributes, and the leaf categories a product may be put on. The admin's writes (D14-A3; matrix: category.create /
 * .update / .deactivate / .reactivate) are at the end of the file.
 *
 * Effective attributes = the category's own attribute definitions plus those of every ancestor (decision 10:
 * inheritance down the tree, no overrides). The product services validate attribute values against exactly
 * this set (`loadAttributeDefinitions`), and the forms and the search filters (D6, D7) are drawn from it.
 *
 * Visibility: every logged-in organization reads categories (RLS says the same). An INACTIVE category — and
 * with it its whole subtree — and an inactive attribute definition are visible to the platform only; for
 * everybody else they simply do not exist (NotFound for a category).
 */
import { and, asc, eq, isNull, ne, or, sql } from "drizzle-orm";
import {
  categoryRefSchema,
  createCategorySchema,
  renameCategorySchema,
  type CategoryRefInput,
  type CategorySummary,
  type CreateCategoryInput,
  type RenameCategoryInput,
} from "@/lib/schemas/category";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import { categories, categoryAttributes, products } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";
import { enqueueCategorySearchSync } from "@/server/search/sync-jobs";
import type { Actor } from "./actor";
import type { AttributeDefinition } from "./attributes";
import { recordAudit } from "./audit";
import {
  ancestorsOf,
  buildCategoryTree,
  categoryLabelOf,
  listLeaves,
  slugOfPath,
  type CategoryNode,
  type CategoryRow,
  type LeafCategory,
} from "./category-tree";
import { Conflict, NotFound, Validation } from "./errors";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const log = getLogger("categories");

/** An attribute definition as the forms and filters need it, with the category it was defined on. */
export type EffectiveAttribute = AttributeDefinition & {
  id: string;
  /** The category that defines it (an ancestor, or the category itself). */
  categoryId: string;
  position: number;
  filterable: boolean;
  sortable: boolean;
};

export type CategoryDetail = {
  category: Pick<
    CategoryNode,
    "id" | "slug" | "name" | "depth" | "isActive" | "isLeaf"
  >;
  /** Root first, the category itself not included. */
  ancestors: { id: string; slug: string; name: string }[];
  /** Own and inherited, ancestors' first; `inherited` is true for the ones defined above this category. */
  attributes: (EffectiveAttribute & { inherited: boolean })[];
};

/** Attribute definitions of the category AND its ancestors (ltree: `a @> b` = a is b or an ancestor of b). */
export async function loadAttributeDefinitions(
  tx: Tx,
  categoryId: string,
): Promise<EffectiveAttribute[]> {
  return tx
    .select({
      id: categoryAttributes.id,
      categoryId: categoryAttributes.categoryId,
      key: categoryAttributes.key,
      label: categoryAttributes.label,
      type: categoryAttributes.type,
      unit: categoryAttributes.unit,
      required: categoryAttributes.required,
      options: categoryAttributes.options,
      minValue: categoryAttributes.minValue,
      maxValue: categoryAttributes.maxValue,
      isActive: categoryAttributes.isActive,
      position: categoryAttributes.position,
      filterable: categoryAttributes.filterable,
      sortable: categoryAttributes.sortable,
    })
    .from(categoryAttributes)
    .innerJoin(categories, eq(categories.id, categoryAttributes.categoryId))
    .where(
      sql`${categories.path} @> (select c.path from categories c where c.id = ${categoryId})`,
    )
    .orderBy(asc(categories.depth), asc(categoryAttributes.position));
}

/** All categories, flat, parents before children. The table is tiny (≤ 3 levels). */
async function loadCategoryRows(tx: Tx): Promise<CategoryRow[]> {
  return tx
    .select({
      id: categories.id,
      parentId: categories.parentId,
      slug: categories.slug,
      name: categories.name,
      depth: categories.depth,
      position: categories.position,
      isActive: categories.isActive,
    })
    .from(categories)
    .orderBy(asc(categories.depth), asc(categories.position));
}

const seesInactive = (actor: Actor) => actor.orgType === "platform";

/** The whole category tree, siblings in their order; the platform also gets the inactive ones. */
export async function listCategoryTree(
  tx: Tx,
  actor: Actor,
): Promise<CategoryNode[]> {
  assertCan(actor, "category.view");
  const rows = warnIfEmptyRead(
    log,
    actor,
    "category.tree",
    await loadCategoryRows(tx),
  );
  return buildCategoryTree(rows, { includeInactive: seesInactive(actor) });
}

/** Every category a product may be put on (leaves), with a readable path — for the category picker. */
export async function listLeafCategories(
  tx: Tx,
  actor: Actor,
): Promise<LeafCategory[]> {
  return listLeaves(await listCategoryTree(tx, actor));
}

/**
 * One category with its breadcrumb and effective attributes. A category that is inactive, or sits under an
 * inactive one, is NotFound for everybody but the platform.
 */
export async function getCategory(
  tx: Tx,
  actor: Actor,
  categoryId: string,
): Promise<CategoryDetail> {
  assertCan(actor, "category.view");
  const rows = await loadCategoryRows(tx);
  const category = rows.find((row) => row.id === categoryId);
  const ancestors = category ? ancestorsOf(rows, categoryId) : null;
  if (!category || !ancestors) throw new NotFound();
  const visible =
    seesInactive(actor) ||
    (category.isActive && ancestors.every((a) => a.isActive));
  if (!visible) throw new NotFound();

  const attributes = (await loadAttributeDefinitions(tx, categoryId))
    .filter((attribute) => seesInactive(actor) || attribute.isActive)
    .map((attribute) => ({
      ...attribute,
      inherited: attribute.categoryId !== categoryId,
    }));

  return {
    category: {
      id: category.id,
      slug: category.slug,
      name: category.name,
      depth: category.depth,
      isActive: category.isActive,
      isLeaf: !rows.some((row) => row.parentId === category.id),
    },
    ancestors: ancestors.map(({ id, slug, name }) => ({ id, slug, name })),
    attributes,
  };
}

// ───────────────────────── writes (D14-A3) ─────────────────────────
//
// The admin adds, renames, deactivates and reactivates categories. Attribute definitions still come from the seed
// (no editor in the MVP), there is no move and no delete, and the slug and ltree path never change after creation.
//
// Rules (decided 05.12.2026):
//   - products live on leaves only, so a category that has products — in ANY status: an archived product can be
//     restored to a draft and a draft activated — gets no sub-category (409 CATEGORY_HAS_PRODUCTS)
//   - a deactivated category hides itself and its subtree from the category tree and the pickers (everybody but the
//     platform), and takes no new product and no product moved in (`assertActiveLeafCategory`). Its products stay
//     visible in search and on their pages and can still be ordered — no migration, no RLS change (README → Known
//     limitations). Its own flag only: reactivating it brings the subtree back as it was.
//   - rename and (de/re)activation enqueue `search.sync` for the category in the same transaction (rule 11): the
//     documents carry the category path's names. (De)activation does not change a document today — visibility does
//     not depend on the category — the job keeps the index right if that ever changes.
//
// Concurrency: a per-category transaction lock (`pg_advisory_xact_lock`, key `category:<id>`, roots `category:root`).
// The admin takes it exclusively on the category it changes (create: on the parent); `assertActiveLeafCategory`
// takes it SHARED on the leaf and every ancestor before it reads them. So an admin adding a sub-category to a leaf
// waits for a supplier who is putting a product on that leaf (and then sees the product), and the other way round.

export const MAX_CATEGORY_DEPTH = 3;

const lockKey = (categoryId: string | null) =>
  `category:${categoryId ?? "root"}`;

async function lockCategory(tx: Tx, categoryId: string | null): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${lockKey(categoryId)}))`,
  );
}

/** Shared locks on the given categories (root first, so two callers always lock in the same order). */
export async function lockCategoriesShared(
  tx: Tx,
  categoryIds: readonly string[],
): Promise<void> {
  for (const id of categoryIds) {
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(hashtext(${lockKey(id)}))`,
    );
  }
}

/** The category and its ancestors, root first (ltree: `a @> b` = a is b or an ancestor of b). Empty when unknown. */
export async function loadCategoryChain(
  tx: Tx,
  categoryId: string,
): Promise<{ id: string; isActive: boolean; depth: number; path: string }[]> {
  return tx
    .select({
      id: categories.id,
      isActive: categories.isActive,
      depth: categories.depth,
      path: categories.path,
    })
    .from(categories)
    .where(
      sql`${categories.path} @> (select c.path from categories c where c.id = ${categoryId})`,
    )
    .orderBy(asc(categories.depth));
}

const summaryColumns = {
  id: categories.id,
  parentId: categories.parentId,
  slug: categories.slug,
  name: categories.name,
  depth: categories.depth,
  position: categories.position,
  isActive: categories.isActive,
};

async function loadSummary(
  tx: Tx,
  categoryId: string,
): Promise<CategorySummary> {
  const [row] = await tx
    .select(summaryColumns)
    .from(categories)
    .where(eq(categories.id, categoryId));
  if (!row) throw new NotFound();
  return row;
}

const siblingsOf = (parentId: string | null) =>
  parentId === null
    ? isNull(categories.parentId)
    : eq(categories.parentId, parentId);

/** No sibling may have the same name, case ignored (`exceptId`: the category being renamed). */
async function assertNameFree(
  tx: Tx,
  parentId: string | null,
  name: string,
  exceptId?: string,
): Promise<void> {
  const [taken] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        siblingsOf(parentId),
        sql`lower(${categories.name}) = lower(${name})`,
        exceptId ? ne(categories.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (taken) {
    throw new Conflict("A category with this name already exists here.", {
      reason: "CATEGORY_NAME_TAKEN",
    });
  }
}

/** `<parent path>.<label>`, with `_2`, `_3`, … when the path (or its slug) is taken. */
async function freePath(
  tx: Tx,
  parentPath: string | null,
  label: string,
): Promise<string> {
  for (let n = 1; n <= 100; n += 1) {
    const own = n === 1 ? label : `${label}_${n}`;
    const candidate = parentPath ? `${parentPath}.${own}` : own;
    const [taken] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        or(
          sql`${categories.path} = ${candidate}::ltree`,
          eq(categories.slug, slugOfPath(candidate)),
        ),
      )
      .limit(1);
    if (!taken) return candidate;
  }
  throw new Error(`No free category path for "${label}"`);
}

/**
 * A new category: a root, or a child of an active category with fewer than three levels above it and no products.
 * It goes last among its siblings. Audited.
 */
export async function createCategory(
  tx: Tx,
  actor: Actor,
  rawInput: CreateCategoryInput,
): Promise<CategorySummary> {
  assertCan(actor, "category.create");
  const input = parseInput(createCategorySchema, rawInput);
  // Before any read: a supplier putting a product on the parent right now holds the shared lock until it commits.
  await lockCategory(tx, input.parentId);

  let parentPath: string | null = null;
  let depth = 1;
  if (input.parentId !== null) {
    const chain = await loadCategoryChain(tx, input.parentId);
    const parent = chain.at(-1);
    if (!parent || parent.id !== input.parentId) throw new NotFound();
    if (parent.depth >= MAX_CATEGORY_DEPTH) {
      throw new Validation(undefined, {
        parentId: [
          `A category can have at most ${MAX_CATEGORY_DEPTH} levels: choose a higher parent.`,
        ],
      });
    }
    if (chain.some((c) => !c.isActive)) {
      throw new Conflict(
        "The parent category (or one above it) is deactivated.",
        { reason: "CATEGORY_INACTIVE" },
      );
    }
    const [product] = await tx
      .select({ id: products.id })
      .from(products)
      .where(eq(products.categoryId, input.parentId))
      .limit(1);
    if (product) {
      throw new Conflict(
        "The parent category has products, so it cannot get a sub-category.",
        { reason: "CATEGORY_HAS_PRODUCTS" },
      );
    }
    parentPath = parent.path;
    depth = parent.depth + 1;
  }
  await assertNameFree(tx, input.parentId, input.name);

  const path = await freePath(tx, parentPath, categoryLabelOf(input.name));
  const [last] = await tx
    .select({
      position: sql<number>`coalesce(max(${categories.position}), -1)::int`,
    })
    .from(categories)
    .where(siblingsOf(input.parentId));
  const [row] = await tx
    .insert(categories)
    .values({
      parentId: input.parentId,
      path,
      slug: slugOfPath(path),
      name: input.name,
      depth,
      position: (last?.position ?? -1) + 1,
    })
    .returning(summaryColumns);
  await recordAudit(tx, actor, {
    action: "category.create",
    entityType: "category",
    entityId: row!.id,
    after: { parentId: row!.parentId, name: row!.name, slug: row!.slug },
  });
  return row!;
}

/** A new name; the slug and the path stay. The same name again changes nothing. Audited, search re-synced. */
export async function renameCategory(
  tx: Tx,
  actor: Actor,
  rawInput: RenameCategoryInput,
): Promise<CategorySummary> {
  assertCan(actor, "category.update");
  const input = parseInput(renameCategorySchema, rawInput);
  const current = await loadSummary(tx, input.categoryId);
  if (current.name === input.name) return current;
  // The same lock as a new sibling's: two names cannot both pass the check below.
  await lockCategory(tx, current.parentId);
  await assertNameFree(tx, current.parentId, input.name, current.id);

  const [row] = await tx
    .update(categories)
    .set({ name: input.name, updatedAt: new Date() })
    .where(eq(categories.id, current.id))
    .returning(summaryColumns);
  await enqueueCategorySearchSync(tx, current.id);
  await recordAudit(tx, actor, {
    action: "category.update",
    entityType: "category",
    entityId: current.id,
    before: { name: current.name },
    after: { name: row!.name },
  });
  return row!;
}

async function setCategoryActive(
  tx: Tx,
  actor: Actor,
  rawInput: CategoryRefInput,
  isActive: boolean,
): Promise<CategorySummary> {
  const action = isActive ? "category.reactivate" : "category.deactivate";
  assertCan(actor, action);
  const input = parseInput(categoryRefSchema, rawInput);
  // A product being put below this category right now commits first (and stays), or sees the new flag.
  await lockCategory(tx, input.categoryId);
  const current = await loadSummary(tx, input.categoryId);
  // Already so (another tab, a double click): nothing to change, nothing to audit.
  if (current.isActive === isActive) return current;

  const [row] = await tx
    .update(categories)
    .set({ isActive, updatedAt: new Date() })
    .where(eq(categories.id, current.id))
    .returning(summaryColumns);
  await enqueueCategorySearchSync(tx, current.id);
  await recordAudit(tx, actor, {
    action,
    entityType: "category",
    entityId: current.id,
    before: { isActive: current.isActive },
    after: { isActive },
  });
  return row!;
}

/** Hides the category and its subtree from everybody but the platform; its products stay orderable. Audited. */
export function deactivateCategory(
  tx: Tx,
  actor: Actor,
  input: CategoryRefInput,
): Promise<CategorySummary> {
  return setCategoryActive(tx, actor, input, false);
}

/** Shows the category again (its subtree as it was, sub-categories keep their own flags). Audited. */
export function reactivateCategory(
  tx: Tx,
  actor: Actor,
  input: CategoryRefInput,
): Promise<CategorySummary> {
  return setCategoryActive(tx, actor, input, true);
}
