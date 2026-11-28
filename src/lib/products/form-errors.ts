/**
 * The product form (D6-A2): what a failed create / update action means for the form. Pure, no React.
 *
 * The form validates with the server's schemas before it sends, so what arrives here is what only the
 * server can know: the SKU is taken, the category was deactivated, the VAT rate is not in the settings,
 * the supplier was suspended, the product was archived or removed meanwhile.
 *
 * Catalogue keys only — the server's messages are English; users read Montenegrin.
 */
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

export function mapProductActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): ProductFormFailure {
  const failed = (
    formKey: ProductFormErrorKey,
    fields: FieldMessages = {},
  ): ProductFormFailure => ({ kind: "failed", formKey, fields });
  // undefined: the request itself failed (network) — nothing more is known.
  if (!result) return failed("products.form.errors.form.generic");
  // The action's own Zod pass rejected what the form's pass accepted: should not happen; no field is known.
  if (result.validationErrors)
    return failed("products.form.errors.form.validation");
  const error = result.serverError;
  if (!error) return failed("products.form.errors.form.generic");

  switch (error.code) {
    case "UNAUTHENTICATED":
      return { kind: "unauthenticated" };
    case "VALIDATION":
      return failed(
        "products.form.errors.form.validation",
        Object.fromEntries(
          Object.keys(error.fieldErrors ?? {}).map(serverField),
        ),
      );
    case "NOT_FOUND":
      return failed("products.errors.notFound");
    case "FORBIDDEN":
      return failed("products.errors.forbidden");
    case "CONFLICT":
      switch (error.reason) {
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
    default:
      return failed("products.form.errors.form.generic");
  }
}
