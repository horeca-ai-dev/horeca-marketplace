/**
 * Contracts (D9-A3, D12-A3): what a failed contract action (request, accept, reject, end) means for the user. Pure, no React.
 *
 * Catalogue keys only — the server's messages are English; users read Montenegrin. The message is shown in
 * the dialog the user acted in, so they read it where they clicked and can close it.
 *
 *   no answer (network)       → generic
 *   Zod / VALIDATION          → invalid     (the note is too long, the payment term is not 0–365 days)
 *   NOT_FOUND                 → notFound    (the supplier is no longer approved; the request is not this
 *                                            organization's, or is gone)
 *   FORBIDDEN                 → forbidden   (the active organization is on the wrong side; a member ends)
 *   CONFLICT with a reason    → the reason's own text (a second request; a request already decided; a
 *                               contract already ended)
 *   CONFLICT without          → the shared "it changed meanwhile" message
 *   UNAUTHENTICATED           → the caller sends the user to the login page
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";

const AGREEMENT_CONFLICT_REASONS = [
  "AGREEMENT_ALREADY_OPEN",
  "AGREEMENT_STATE_INVALID",
] as const;
type AgreementConflictReason = (typeof AGREEMENT_CONFLICT_REASONS)[number];

export type AgreementErrorKey =
  | `agreements.errors.${"generic" | "invalid" | "notFound" | "forbidden"}`
  | `errors.conflict.reason.${AgreementConflictReason}`
  | "errors.conflict.message";

export type AgreementActionFailure =
  | { kind: "unauthenticated" }
  | {
      kind: "failed";
      key: AgreementErrorKey;
      /** The page shows something that is no longer true (already requested / decided): read it again. */
      stale: boolean;
    };

type ActionErrorLike = { code: string; reason?: string };

/** One failure (src/lib/actions/classify.ts) → the contract dialog's message. Every code is a case: a new one fails lint. */
export function agreementFailure(
  failure: HandledFailure,
): Extract<AgreementActionFailure, { kind: "failed" }> {
  const failed = (key: AgreementErrorKey, stale = false) =>
    ({ kind: "failed", key, stale }) as const;
  switch (failure.code) {
    case "VALIDATION":
      return failed("agreements.errors.invalid");
    case "NOT_FOUND":
      return failed("agreements.errors.notFound", true);
    case "FORBIDDEN":
      return failed("agreements.errors.forbidden");
    case "CONFLICT": {
      const reason = AGREEMENT_CONFLICT_REASONS.find(
        (r) => r === failure.reason,
      );
      return failed(
        reason ? `errors.conflict.reason.${reason}` : "errors.conflict.message",
        true,
      );
    }
    case "NETWORK":
    case "INTERNAL":
      return failed("agreements.errors.generic");
  }
}

export function mapAgreementActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): AgreementActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return agreementFailure(failure);
}
