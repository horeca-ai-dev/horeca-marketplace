/**
 * Row actions of the supplier's product table (D6-A1). Pure, no React.
 *
 * WHICH changes a row offers comes from the status machine itself (`transitionProduct`), so the menu can
 * never offer a change the server would refuse — one place decides (rule 10). The table shows one of
 * them as the visible action and the rest in the "⋯" menu; archiving is never the visible one (it hides
 * the product from buyers, so it sits in the menu behind a confirmation).
 *
 * WHAT the user reads when a change fails: a catalogue key, never the server's English text.
 */
import {
  PRODUCT_EVENTS,
  type ProductEvent,
  type ProductStatusValue,
} from "@/lib/schemas/product";
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import type { ConflictReason, FieldErrors } from "@/server/domain/errors";
import { transitionProduct } from "@/server/domain/product-status";

/** The visible action, in order of preference; `archive` is menu-only. */
const VISIBLE_ORDER: readonly ProductEvent[] = [
  "activate",
  "restore",
  "deactivate",
];

export type ProductRowActions = {
  visible: ProductEvent | null;
  menu: ProductEvent[];
};

export function allowedProductEvents(
  status: ProductStatusValue,
): ProductEvent[] {
  return PRODUCT_EVENTS.filter((event) => {
    try {
      transitionProduct(status, event);
      return true;
    } catch {
      return false;
    }
  });
}

export function productRowActions(
  status: ProductStatusValue,
): ProductRowActions {
  const allowed = allowedProductEvents(status);
  const visible = VISIBLE_ORDER.find((e) => allowed.includes(e)) ?? null;
  return { visible, menu: allowed.filter((e) => e !== visible) };
}

export type ProductStatusErrorKey =
  | `products.errors.${"incomplete" | "category" | "notFound" | "forbidden" | "generic"}`
  | "errors.conflict.message"
  | `errors.conflict.reason.${Extract<ConflictReason, "SUPPLIER_SUSPENDED" | "PRODUCT_STATUS_INVALID">}`;

export type ProductStatusFailure =
  { kind: "unauthenticated" } | { kind: "message"; key: ProductStatusErrorKey };

type ActionErrorLike = {
  code: string;
  reason?: ConflictReason;
  fieldErrors?: FieldErrors;
};

/** One failure (src/lib/actions/classify.ts) → the product table's message. Every code is a case: a new one fails lint. */
export function statusChangeFailure(
  failure: HandledFailure,
): ProductStatusFailure {
  const message = (key: ProductStatusErrorKey) =>
    ({ kind: "message", key }) as const;
  switch (failure.code) {
    case "NOT_FOUND":
      return message("products.errors.notFound");
    case "FORBIDDEN":
      return message("products.errors.forbidden");
    // Activating re-checks the product: the category must still be an active leaf, every required
    // attribute present. Both are fixed in the product form, not here. A Zod rejection (the table sends
    // only known events) names no such field: the generic text.
    case "VALIDATION": {
      if (failure.source === "schema")
        return message("products.errors.generic");
      const fields = Object.keys(failure.fieldErrors);
      if (fields.includes("categoryId"))
        return message("products.errors.category");
      if (fields.some((f) => f.startsWith("attributes.")))
        return message("products.errors.incomplete");
      return message("products.errors.generic");
    }
    case "CONFLICT":
      switch (failure.reason) {
        case "SUPPLIER_SUSPENDED":
          return message("errors.conflict.reason.SUPPLIER_SUSPENDED");
        case "PRODUCT_STATUS_INVALID":
          return message("errors.conflict.reason.PRODUCT_STATUS_INVALID");
        default:
          return message("errors.conflict.message");
      }
    // No answer (network), or an unexpected server error.
    case "NETWORK":
    case "INTERNAL":
      return message("products.errors.generic");
  }
}

/** The result of `setProductStatusAction` that has no `data` → what to tell the user. */
export function productStatusFailure(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): ProductStatusFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return statusChangeFailure(failure);
}
