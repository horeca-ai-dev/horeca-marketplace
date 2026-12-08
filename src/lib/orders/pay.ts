/**
 * The „Platite" button (D11-A5; contract `src/lib/schemas/payment.ts`, D11-B2): when it is shown, and what a failed
 * `payOrderAction` means for the buyer. Pure, no React.
 *
 * Shown only while the order's `paymentStatus` is `unpaid` — the worker's word, written from the signed callback.
 * Never for `paid`, `refund_due` or `not_applicable` (direct-only, or the card part cancelled).
 *
 * Catalogue keys only — the server's messages are English; users read Montenegrin.
 *
 *   no answer (network)       → generic
 *   Zod / NOT_FOUND           → notFound   stale (the id comes from a page the server drew: the order is gone)
 *   FORBIDDEN                 → the shared "your role does not allow this" text
 *   CONFLICT NOTHING_TO_PAY   → its own text   stale (paid meanwhile — the worker may not have recorded it yet)
 *   CONFLICT without / other  → the shared "it changed meanwhile" message   stale
 *   UNAUTHENTICATED           → the caller sends the user to the login page
 * `unavailable` is an answer, not an error: the screen shows `buyerOrders.pay.unavailable`.
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import type { OrderDetail } from "@/lib/schemas/order";

export function canPayOrder(order: Pick<OrderDetail, "paymentStatus">) {
  return order.paymentStatus === "unpaid";
}

export type PayOrderErrorKey =
  | `buyerOrders.pay.${"generic" | "notFound"}`
  | "errors.forbidden.message"
  | "errors.conflict.reason.NOTHING_TO_PAY"
  | "errors.conflict.message";

export type PayOrderActionFailure =
  | { kind: "unauthenticated" }
  | {
      kind: "failed";
      key: PayOrderErrorKey;
      /** The page shows something that is no longer true: read it again (the button may disappear). */
      stale: boolean;
    };

type ActionErrorLike = { code: string; reason?: string };

/** One failure (src/lib/actions/classify.ts) → the „Platite" button's message. Every code is a case: a new one fails lint. */
export function payOrderFailure(
  failure: HandledFailure,
): PayOrderActionFailure {
  const failed = (key: PayOrderErrorKey, stale = false) =>
    ({ kind: "failed", key, stale }) as const;
  switch (failure.code) {
    // Zod: the id comes from a page the server drew, so the order is gone. The domain has no VALIDATION here.
    case "VALIDATION":
      return failure.source === "schema"
        ? failed("buyerOrders.pay.notFound", true)
        : failed("buyerOrders.pay.generic");
    case "NOT_FOUND":
      return failed("buyerOrders.pay.notFound", true);
    case "FORBIDDEN":
      return failed("errors.forbidden.message");
    case "CONFLICT":
      return failed(
        failure.reason === "NOTHING_TO_PAY"
          ? "errors.conflict.reason.NOTHING_TO_PAY"
          : "errors.conflict.message",
        true,
      );
    case "NETWORK":
    case "INTERNAL":
      return failed("buyerOrders.pay.generic");
  }
}

export function mapPayOrderActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): PayOrderActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return payOrderFailure(failure);
}
