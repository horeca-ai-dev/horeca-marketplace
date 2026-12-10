/**
 * What both product form pages read (D6-A2), inside the page's one transaction: the leaf categories for
 * the picker and — for the category the form is drawn for — its attribute definitions (own and inherited,
 * through the domain's `getCategory`).
 *
 * Which category: `?category=<id>` when the user has just chosen one in the form, otherwise the
 * product's saved one. Anything that is not an offered leaf (a stale link, a deactivated category, a
 * made-up id) is treated as "none chosen" — the form then asks for a category instead of a 404.
 *
 * `loadSuggestion` (stretch S3, D17-A1): the AI attribute suggestion behind `?ai=<requestId>`, read in the same
 * transaction. The form polls it with `router.refresh()` while it is `pending`.
 */
import "server-only";
import { z } from "zod";
import { env } from "@/env";
import type { AttributeSuggestionView } from "@/lib/schemas/ai-suggestion";
import { getAttributeSuggestion } from "@/server/ai/suggestions";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { getCategory, listLeafCategories } from "@/server/domain/categories";
import { Conflict, Forbidden, NotFound } from "@/server/domain/errors";
import type { ProductFormCategory } from "./product-form";

export type FormCategories = {
  categories: { id: string; label: string }[];
  category: ProductFormCategory | null;
};

/** The `category` search parameter as an id, or undefined (missing, repeated, not a UUID). */
export function readCategoryParam(
  value: string | string[] | undefined,
): string | undefined {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export async function loadFormCategories(
  tx: Tx,
  actor: Actor,
  categoryId: string | undefined,
): Promise<FormCategories> {
  const leaves = await listLeafCategories(tx, actor);
  const categories = leaves.map((leaf) => ({ id: leaf.id, label: leaf.label }));
  if (!categoryId || !leaves.some((leaf) => leaf.id === categoryId)) {
    return { categories, category: null };
  }
  const detail = await getCategory(tx, actor, categoryId);
  // Only what the form draws and validates with — no internal columns to the client.
  const definitions: AttributeDefinition[] = detail.attributes.map((a) => ({
    key: a.key,
    label: a.label,
    type: a.type,
    unit: a.unit,
    required: a.required,
    options: a.options,
    minValue: a.minValue,
    maxValue: a.maxValue,
    isActive: a.isActive,
  }));
  return { categories, category: { id: categoryId, definitions } };
}

/**
 * The suggestion to show, or null when there is none: no id in the URL, AI is off, the id is not a request of
 * this supplier (a link from somebody else), or the service refuses. None of these is an error of the PAGE —
 * the form simply shows no suggestion (a thrown NotFound would replace the form, and what was typed, with a 404).
 * Anything else (the database) still is an error.
 */
export async function loadSuggestion(
  tx: Tx,
  actor: Actor,
  requestId: string | undefined,
): Promise<AttributeSuggestionView | null> {
  if (!requestId || !env.AI_ENABLED) return null;
  try {
    return await getAttributeSuggestion(tx, actor, { requestId });
  } catch (error) {
    if (
      error instanceof NotFound ||
      error instanceof Conflict ||
      error instanceof Forbidden
    ) {
      return null;
    }
    throw error;
  }
}
