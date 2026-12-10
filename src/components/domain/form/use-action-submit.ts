"use client";

/**
 * Sends a Server Action from a dialog or a button (mentor review MR-B5): one call at a time, the answer
 * classified, the session's end handled. Wiring only — the logic is `runGuarded` (src/lib/actions/submit.ts).
 *
 *   const { submit, pending } = useActionSubmit(endAgreementAction, {
 *     onSuccess: (data, input) => { … },          // may return "leaving": the button stays pending
 *     onFailure: (failure) => setError(agreementFailure(failure).key),
 *   });
 *   <form onSubmit={(event) => { event.preventDefault(); void submit({ agreementId }); }}>
 *
 * No next-intl here: the caller maps the failure to a catalogue key. An expired session goes to the login page
 * (`onUnauthenticated` replaces that) and the button stays pending while the page leaves.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionResultLike, HandledFailure } from "@/lib/actions/classify";
import { runGuarded } from "@/lib/actions/submit";
import { loadPage } from "@/lib/auth/load-page";

/** A Server Action, or a wrapper around one (create or update; adding an idempotency key). */
export type SubmitAction<Input, Data> = (
  input: Input,
) => Promise<ActionResultLike<Data> | undefined>;

export const toLogin = () => loadPage("/prijava");

export function useActionSubmit<Input, Data>(
  action: SubmitAction<Input, Data>,
  options: {
    onSuccess(data: Data, input: Input): void | "leaving";
    onFailure(failure: HandledFailure): void | Promise<void>;
    onUnauthenticated?(): void;
  },
) {
  const [pending, setPending] = useState(false);
  // Blocks a second submit that arrives before React has disabled the button.
  const lock = useRef(false);
  // The action and the handlers of the latest render: `submit` keeps one identity.
  const latest = useRef({ action, options });
  useEffect(() => {
    latest.current = { action, options };
  });

  const submit = useCallback(async (input: Input) => {
    let result;
    try {
      result = await runGuarded(
        lock,
        () => {
          setPending(true);
          return latest.current.action(input);
        },
        {
          success: (data) => latest.current.options.onSuccess(data, input),
          unauthenticated: () =>
            (latest.current.options.onUnauthenticated ?? toLogin)(),
          failure: (failure) => latest.current.options.onFailure(failure),
        },
      );
    } catch (error) {
      // A handler threw: the lock is free again, so the button must be too.
      setPending(false);
      throw error;
    }
    if (result === "done") setPending(false);
    return result;
  }, []);

  return { submit, pending };
}
