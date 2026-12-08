/**
 * The error a Server Action answers with (mentor review MR-B5) — the `serverError` of every action result, built by
 * `handleServerError` in src/server/actions/safe-action.ts. Pure: the server imports below are types only, so
 * browser code may import this file.
 *
 * `ACTION_ERROR_CODES` is the one list of codes the browser may receive. It is a value (not only a type) so that
 * `classifyActionResult` can check at run time that a code is one it knows.
 */
import type {
  ConflictReason,
  DomainErrorCode,
  FieldErrors,
} from "@/server/domain/errors";

export const ACTION_ERROR_CODES = [
  "UNAUTHENTICATED",
  "NOT_FOUND",
  "FORBIDDEN",
  "CONFLICT",
  "VALIDATION",
  "INTERNAL",
] as const;
export type ActionErrorCode = (typeof ACTION_ERROR_CODES)[number];

/** `true` only when A and B are the same union; otherwise `never`, and the assignment below fails to compile. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

/** A code added to (or removed from) the domain's errors without this list is a type error here. */
export const CODES_IN_SYNC: Same<
  ActionErrorCode,
  DomainErrorCode | "INTERNAL"
> = true;

export type ActionError = {
  ok: false;
  code: ActionErrorCode;
  message: string;
  fieldErrors?: FieldErrors;
  /** Only on CONFLICT, and only when the domain gave one: lets the form pick a field without reading the message. */
  reason?: ConflictReason;
};
