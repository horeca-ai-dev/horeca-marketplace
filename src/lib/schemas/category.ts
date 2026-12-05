/**
 * Category management by the platform admin (D14-A3; the domain is `src/server/domain/categories.ts`; matrix:
 * category.create / .update / .deactivate / .reactivate). Shared by the admin screen and the services (rule 13).
 * Unknown keys are rejected.
 *
 * Only the NAME is given: the slug and the ltree path are made from it by the service and never change afterwards
 * (a rename keeps them, so links and search filters keep working). No move in the MVP, no delete.
 */
import { z } from "zod";

/** Shown to users, so it is Montenegrin data (decision 012 §10). */
export const CATEGORY_NAME_MAX = 80;

const name = z.string().trim().min(2).max(CATEGORY_NAME_MAX);

/** A new category: a root (`parentId: null`) or a child of an existing one. It goes last among its siblings. */
export const createCategorySchema = z.strictObject({
  parentId: z.uuid().nullable(),
  name,
});

export const renameCategorySchema = z.strictObject({
  categoryId: z.uuid(),
  name,
});

/** Deactivate / reactivate: only the category's own flag changes; its sub-categories follow it on the screens. */
export const categoryRefSchema = z.strictObject({
  categoryId: z.uuid(),
});

export type CreateCategoryInput = z.input<typeof createCategorySchema>;
export type RenameCategoryInput = z.input<typeof renameCategorySchema>;
export type CategoryRefInput = z.input<typeof categoryRefSchema>;

/** What every write answers: the category after the change. */
export type CategorySummary = {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  depth: number;
  position: number;
  isActive: boolean;
};
