/**
 * The product form (D6-A2): what a failed create / update action means for the form. Pure, no React.
 *
 * The form validates with the server's schemas before it sends, so what arrives here is what only the
 * server can know: the SKU is taken, the category was deactivated, the VAT rate is not in the settings,
 * the supplier was suspended, the product was archived or removed meanwhile.
 *
 * Catalogue keys only — the server's messages are English; users read Montenegrin.
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import type { ConflictReason, FieldErrors } from "@/server/domain/errors";
import {
  attributePath,
  type FieldMessage,
  type FieldMessages,
} from "./product-form";

export type ProductFormErrorKey =
  | `products.form.errors.form.${"validation" | "changed" | "generic"}`
  | `products.errors.${"notFound" | "forbidden"}`
  | "errors.conflict.reason.SUPPLIER_SUSPENDED";

export type ProductFormFailure =
  /** No session (any more): the form sends the user to the login page. */
  | { kind: "unauthenticated" }
  /** One message above the form, and the fields to mark (may be none). */
  | { kind: "failed"; formKey: ProductFormErrorKey; fields: FieldMessages };

type ActionErrorLike = {
  code: string;
  reason?: ConflictReason;
  fieldErrors?: FieldErrors;
};

/** A field the domain rejected → the form's field and its message. */
function serverField(path: string): [string, FieldMessage] {
  if (path.startsWith("attributes.")) {
    const key = path.slice("attributes.".length);
    return [
      attributePath(key),
      { key: "products.form.errors.attribute.invalid" },
    ];
  }
  switch (path) {
    // The form only offers active leaves; a rejection means the category changed since the page loaded.
    case "categoryId":
      return [
        "categoryId",
        { key: "products.form.errors.categoryId.unavailable" },
      ];
    case "vatRateBps":
      return [
        "vatRateBps",
        { key: "products.form.errors.vatRateBps.required" },
      ];
    case "basePriceCents":
      return ["price", { key: "products.form.errors.price.range" }];
    default:
      return [path, { key: "products.form.errors.field.invalid" }];
  }
}

/** One failure (src/lib/actions/classify.ts) → what the product form shows. Every code is a case: a new one fails lint. */
export function productFormFailure(
  failure: HandledFailure,
): ProductFormFailure {
  const failed = (
    formKey: ProductFormErrorKey,
    fields: FieldMessages = {},
  ): ProductFormFailure => ({ kind: "failed", formKey, fields });
  switch (failure.code) {
    case "VALIDATION":
      // The action's own Zod pass rejected what the form's pass accepted: should not happen; no field is known.
      if (failure.source === "schema")
        return failed("products.form.errors.form.validation");
      return failed(
        "products.form.errors.form.validation",
        Object.fromEntries(Object.keys(failure.fieldErrors).map(serverField)),
      );
    case "NOT_FOUND":
      return failed("products.errors.notFound");
    case "FORBIDDEN":
      return failed("products.errors.forbidden");
    case "CONFLICT":
      switch (failure.reason) {
        case "SKU_TAKEN":
          return failed("products.form.errors.form.validation", {
            sku: { key: "errors.conflict.reason.SKU_TAKEN" },
          });
        case "SUPPLIER_SUSPENDED":
          return failed("errors.conflict.reason.SUPPLIER_SUSPENDED");
        // No reason: the product was archived while the form was open.
        default:
          return failed("products.form.errors.form.changed");
      }
    // No answer (network), or an unexpected server error.
    case "NETWORK":
    case "INTERNAL":
      return failed("products.form.errors.form.generic");
  }
}

export function mapProductActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): ProductFormFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return productFormFailure(failure);
}
