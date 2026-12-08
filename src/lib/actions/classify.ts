/**
 * What a Server Action's result means, in one place (mentor review MR-B5). Pure, no React, no server code.
 *
 * Every action answers in one of three shapes (src/server/actions/safe-action.ts):
 *   { data }                                            success
 *   { validationErrors: { formErrors, fieldErrors } }   the action's Zod schema rejected the input
 *   { serverError: ActionError }                        a domain error, or INTERNAL for anything else
 * and a call that never got an answer (the network) gives `undefined`. `classifyActionResult` turns all of these
 * into one `ActionOutcome`; a form's map then switches on `failure.code` WITHOUT a `default:`, so a new code is a
 * lint and type error in every map instead of silently landing in a generic message.
 */
import type { ConflictReason, FieldErrors } from "@/server/domain/errors";
import {
  ACTION_ERROR_CODES,
  type ActionError,
  type ActionErrorCode,
} from "./action-error";

/** The part of a next-safe-action result the classifier reads. */
export type ActionResultLike<Data> = {
  data?: Data;
  serverError?: ActionError;
  validationErrors?: {
    formErrors?: string[];
    fieldErrors?: Record<string, string[] | undefined>;
  };
};

/** The codes that carry nothing else: every action code except the two below, plus NETWORK (no answer at all). */
type PlainCode =
  Exclude<ActionErrorCode, "VALIDATION" | "CONFLICT"> | "NETWORK";

/**
 * Why an action failed. Built from `ActionErrorCode`, so a code added to `ACTION_ERROR_CODES` becomes a new member
 * here — and a missing case in every map's switch.
 */
export type ActionFailure =
  | { [C in PlainCode]: { code: C } }[PlainCode]
  /** `schema`: the action's Zod pass; `domain`: the domain's own check (`Validation`). */
  | {
      code: "VALIDATION";
      source: "schema" | "domain";
      fieldErrors: FieldErrors;
    }
  /** `reason` is passed on as the server sent it; every switch on it keeps a `default:` for one it does not know. */
  | { code: "CONFLICT"; reason: ConflictReason | undefined };

export type ActionFailureCode = ActionFailure["code"];

/** What a map handles itself: UNAUTHENTICATED is the caller's (it sends the user to the login page). */
export type HandledFailure = Exclude<
  ActionFailure,
  { code: "UNAUTHENTICATED" }
>;

export type ActionOutcome<Data> =
  { ok: true; data: Data } | { ok: false; failure: ActionFailure };

/** A code from a newer server than this tab's code (or from nowhere) is not one the switches know. */
function isKnownCode(code: string): code is ActionErrorCode {
  return (ACTION_ERROR_CODES as readonly string[]).includes(code);
}

/** Zod's flattened field errors without the keys it left `undefined`. */
function definedFieldErrors(
  fieldErrors: Record<string, string[] | undefined> | undefined,
): FieldErrors {
  const out: FieldErrors = {};
  for (const [field, messages] of Object.entries(fieldErrors ?? {})) {
    if (messages !== undefined) out[field] = messages;
  }
  return out;
}

export function classifyActionResult<Data>(
  result: ActionResultLike<Data> | undefined,
): ActionOutcome<Data> {
  const fail = (failure: ActionFailure) => ({ ok: false, failure }) as const;
  // 1. No answer: the request itself failed (network) — nothing more is known.
  if (result === undefined) return fail({ code: "NETWORK" });
  // 2. `data: null` is not a success: no action of ours answers with null.
  if (result.data !== undefined && result.data !== null)
    return { ok: true, data: result.data };
  // 3. The action's Zod schema rejected the input.
  if (result.validationErrors) {
    return fail({
      code: "VALIDATION",
      source: "schema",
      fieldErrors: definedFieldErrors(result.validationErrors.fieldErrors),
    });
  }
  const error = result.serverError;
  // 4. Neither data nor an error: treat it like no answer.
  if (!error) return fail({ code: "NETWORK" });
  // 5. The type says this cannot happen; an old tab talking to a newer server can.
  if (!isKnownCode(error.code)) return fail({ code: "INTERNAL" });
  // 6. By code.
  switch (error.code) {
    case "VALIDATION":
      return fail({
        code: "VALIDATION",
        source: "domain",
        fieldErrors: error.fieldErrors ?? {},
      });
    case "CONFLICT":
      return fail({ code: "CONFLICT", reason: error.reason });
    // The plain codes pass through as they are; a new one lands in the maps, not here.
    default:
      return fail({ code: error.code });
  }
}
