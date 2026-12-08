/**
 * Sending a Server Action from a form or a dialog, without React (mentor review MR-B5). Pure, so the logic the
 * hooks (src/components/domain/form/use-action-submit.ts, use-action-form.ts) only wire up is tested in node.
 *
 *   runGuarded       one call at a time (the lock), the answer classified, one of three handlers called
 *   planFormFailure  a failure → the form's message key and the fields to mark
 */
import type { ConflictReason } from "@/server/domain/errors";
import {
  classifyActionResult,
  type ActionFailure,
  type ActionResultLike,
  type HandledFailure,
} from "./classify";

/** A React ref fits: `useRef(false)`. */
export type Lock = { current: boolean };

/**
 * Runs `call` unless the lock is held — a second click that arrives before React has disabled the button is
 * "skipped". A rejected call (the network) is the classifier's NETWORK.
 *
 * The lock is released when the handlers are done, also when one throws. It stays held when the page is going
 * away: `success` answered "leaving", or the session is gone and `unauthenticated` sent the user to the login page.
 */
export async function runGuarded<Data>(
  lock: Lock,
  call: () => Promise<ActionResultLike<Data> | undefined>,
  on: {
    success(data: Data): void | "leaving";
    unauthenticated(): void;
    failure(failure: HandledFailure): void | Promise<void>;
  },
): Promise<"skipped" | "done" | "leaving"> {
  if (lock.current) return "skipped";
  lock.current = true;
  let leaving = false;
  try {
    // Only a rejection is "no answer"; an error thrown by `call` itself is a bug and is not hidden.
    const outcome = classifyActionResult(await call().catch(() => undefined));
    if (outcome.ok) {
      leaving = on.success(outcome.data) === "leaving";
    } else if (outcome.failure.code === "UNAUTHENTICATED") {
      on.unauthenticated();
      leaving = true;
    } else {
      await on.failure(outcome.failure);
    }
    return leaving ? "leaving" : "done";
  } finally {
    if (!leaving) lock.current = false;
  }
}

/** A field to mark as invalid: React Hook Form's `setError(path, { type, message })`. */
export type FieldMark<P extends string> = {
  path: P;
  type?: string;
  message?: string;
};

/**
 * What a form shows for a failure: `formKey` above the form (always `formMessage(failure)`) and the fields to mark.
 *   CONFLICT with a reason in `fieldMap`  → that field
 *   VALIDATION                            → `invalidFields(failure, values)` — usually the shared schema run again
 *   anything else                         → no field
 * A mark without a `type` gets "server".
 */
export function planFormFailure<P extends string, K extends string>(
  failure: HandledFailure,
  values: unknown,
  o: {
    formMessage(failure: HandledFailure): K | null;
    fieldMap?: Partial<Record<ConflictReason, FieldMark<P>>>;
    invalidFields?(
      failure: Extract<ActionFailure, { code: "VALIDATION" }>,
      values: unknown,
    ): FieldMark<P>[];
  },
): { formKey: K | null; marks: FieldMark<P>[] } {
  let marks: FieldMark<P>[] = [];
  if (failure.code === "CONFLICT") {
    const mark = failure.reason ? o.fieldMap?.[failure.reason] : undefined;
    if (mark) marks = [mark];
  } else if (failure.code === "VALIDATION") {
    marks = o.invalidFields?.(failure, values) ?? [];
  }
  return {
    formKey: o.formMessage(failure),
    marks: marks.map((mark) => ({ ...mark, type: mark.type ?? "server" })),
  };
}
