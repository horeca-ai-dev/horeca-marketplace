/**
 * The admin's category dialogs as pure logic (D14-A3): the name as typed, and what a failed action means. No
 * React, no server — the dialogs only draw what these functions answer.
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import { CATEGORY_NAME_MAX } from "@/lib/schemas/category";

/** The shortest name the shared schema takes (`src/lib/schemas/category.ts`; the test checks they agree). */
export const CATEGORY_NAME_MIN = 2;

export type CategoryNameError = "required" | "tooShort" | "tooLong";

/** The name as it will be saved (trimmed), or why it cannot be. */
export function parseCategoryName(
  text: string,
): { ok: true; name: string } | { ok: false; error: CategoryNameError } {
  const name = text.trim();
  if (name.length === 0) return { ok: false, error: "required" };
  if (name.length < CATEGORY_NAME_MIN) return { ok: false, error: "tooShort" };
  if (name.length > CATEGORY_NAME_MAX) return { ok: false, error: "tooLong" };
  return { ok: true, name };
}

/**
 * What a failed category action means. Catalogue keys only — the server's messages are English; the admin reads
 * Montenegrin.
 *
 *   no answer (network)              → generic
 *   Zod / VALIDATION                 → invalid
 *   VALIDATION on `parentId`         → tooDeep    stale (a fourth level: the screen does not offer it)
 *   NOT_FOUND                        → notFound   stale (the category is gone — or the actor is not the platform)
 *   FORBIDDEN                        → the shared "your role does not allow this" text
 *   CONFLICT CATEGORY_NAME_TAKEN     → its own text, at the name field
 *   CONFLICT CATEGORY_HAS_PRODUCTS   → its own text
 *   CONFLICT CATEGORY_INACTIVE       → its own text   stale (it was deactivated meanwhile)
 *   CONFLICT without / other         → the shared "it changed meanwhile" message   stale
 *   UNAUTHENTICATED                  → the caller sends the user to the login page
 */
export type CategoryErrorKey =
  | `adminCategories.errors.${"generic" | "invalid" | "tooDeep" | "notFound"}`
  | "errors.forbidden.message"
  | `errors.conflict.reason.${"CATEGORY_NAME_TAKEN" | "CATEGORY_HAS_PRODUCTS" | "CATEGORY_INACTIVE"}`
  | "errors.conflict.message";

export type CategoryActionFailure =
  | { kind: "unauthenticated" }
  | {
      kind: "failed";
      key: CategoryErrorKey;
      /** The tree on the page is no longer true: read it again. */
      stale: boolean;
      /** The message belongs to the name field, not to the form as a whole. */
      field?: "name";
    };

type ActionErrorLike = {
  code: string;
  reason?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

/** One failure (src/lib/actions/classify.ts) → the category dialog's message. Every code is a case: a new one fails lint. */
export function categoryFailure(
  failure: HandledFailure,
): CategoryActionFailure {
  const failed = (key: CategoryErrorKey, stale = false) =>
    ({ kind: "failed", key, stale }) as const;
  switch (failure.code) {
    // Only the domain's check names `parentId` (a fourth level); a Zod rejection is always "invalid".
    case "VALIDATION":
      return failure.source === "domain" && failure.fieldErrors.parentId
        ? failed("adminCategories.errors.tooDeep", true)
        : failed("adminCategories.errors.invalid");
    case "NOT_FOUND":
      return failed("adminCategories.errors.notFound", true);
    case "FORBIDDEN":
      return failed("errors.forbidden.message");
    case "CONFLICT":
      switch (failure.reason) {
        case "CATEGORY_NAME_TAKEN":
          return {
            ...failed("errors.conflict.reason.CATEGORY_NAME_TAKEN"),
            field: "name",
          };
        case "CATEGORY_HAS_PRODUCTS":
          return failed("errors.conflict.reason.CATEGORY_HAS_PRODUCTS");
        case "CATEGORY_INACTIVE":
          return failed("errors.conflict.reason.CATEGORY_INACTIVE", true);
        default:
          return failed("errors.conflict.message", true);
      }
    case "NETWORK":
    case "INTERNAL":
      return failed("adminCategories.errors.generic");
  }
}

export function mapCategoryActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): CategoryActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return categoryFailure(failure);
}
