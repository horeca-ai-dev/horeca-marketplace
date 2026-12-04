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

export function mapAgreementActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): AgreementActionFailure {
  const failed = (key: AgreementErrorKey, stale = false) =>
    ({ kind: "failed", key, stale }) as const;
  // undefined: the request itself failed (network) — nothing more is known.
  if (!result) return failed("agreements.errors.generic");
  if (result.validationErrors) return failed("agreements.errors.invalid");
  const error = result.serverError;
  switch (error?.code) {
    case "VALIDATION":
      return failed("agreements.errors.invalid");
    case "UNAUTHENTICATED":
      return { kind: "unauthenticated" };
    case "NOT_FOUND":
      return failed("agreements.errors.notFound", true);
    case "FORBIDDEN":
      return failed("agreements.errors.forbidden");
    case "CONFLICT": {
      const reason = AGREEMENT_CONFLICT_REASONS.find((r) => r === error.reason);
      return failed(
        reason ? `errors.conflict.reason.${reason}` : "errors.conflict.message",
        true,
      );
    }
    default:
      return failed("agreements.errors.generic");
  }
}
