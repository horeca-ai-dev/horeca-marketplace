"use client";

/**
 * Submits a React Hook Form through a Server Action (mentor review MR-B5) — the handler every form used to copy.
 * Wiring only: the logic is `runGuarded` and `planFormFailure` (src/lib/actions/submit.ts).
 *
 *   const form = useForm({ resolver: zodResolver(schema), shouldFocusError: false, … });
 *   const { onSubmit, pending, formError, focusRequest } = useActionForm(action, form, {
 *     onSuccess: (data, input) => { … },                 // may return "leaving": the button stays pending
 *     formMessage: (failure) => companyFailure(failure).formKey,
 *     invalidFields: (_failure, values) => …,            // which fields a 422 marks
 *   });
 *   <form method="post" noValidate onSubmit={onSubmit}>
 *     <ErrorSummary focusRequest={focusRequest} message={formError ? t(formError) : undefined} … />
 *
 * After a failed submit (the browser's own check or the server's answer) the error summary takes the focus.
 * No next-intl here: `formError` is a catalogue key. An expired session goes to the login page.
 */
import { useEffect, useRef, useState, type BaseSyntheticEvent } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import type { ConflictReason } from "@/server/domain/errors";
import type { ActionFailure, HandledFailure } from "@/lib/actions/classify";
import {
  planFormFailure,
  runGuarded,
  type FieldMark,
} from "@/lib/actions/submit";
import { useErrorSummary } from "./error-summary";
import { toLogin, type SubmitAction } from "./use-action-submit";

export function useActionForm<
  Values extends FieldValues,
  Output,
  Data,
  Key extends string,
>(
  action: SubmitAction<Output, Data>,
  form: UseFormReturn<Values, unknown, Output>,
  options: {
    onSuccess(data: Data, input: Output): void | "leaving";
    /** The message above the form for this failure. */
    formMessage(failure: HandledFailure): Key | null;
    /** A 409 with one of these reasons marks the field. */
    fieldMap?: Partial<Record<ConflictReason, FieldMark<Path<Values>>>>;
    /** The fields a 422 marks; `values` are the form's current values. */
    invalidFields?(
      failure: Extract<ActionFailure, { code: "VALIDATION" }>,
      values: unknown,
    ): FieldMark<Path<Values>>[];
    onFailure?(failure: HandledFailure): void;
    onUnauthenticated?(): void;
  },
) {
  const { focusRequest, focus: focusSummary } = useErrorSummary();
  const [formError, setFormError] = useState<Key | null>(null);
  // The page is going away (login page, or the caller's own navigation): the button stays pending.
  const [leaving, setLeaving] = useState(false);
  // Blocks a second submit that arrives before React has disabled the button.
  const lock = useRef(false);
  const latest = useRef({ action, options });
  useEffect(() => {
    latest.current = { action, options };
  });

  async function onValid(values: Output) {
    await runGuarded(
      lock,
      () => {
        setFormError(null);
        return latest.current.action(values);
      },
      {
        success(data) {
          const next = latest.current.options.onSuccess(data, values);
          if (next === "leaving") setLeaving(true);
          return next;
        },
        unauthenticated() {
          setLeaving(true);
          (latest.current.options.onUnauthenticated ?? toLogin)();
        },
        failure(failure) {
          const { options } = latest.current;
          const plan = planFormFailure(failure, form.getValues(), options);
          for (const { path, ...error } of plan.marks) {
            form.setError(path, error);
          }
          setFormError(plan.formKey);
          focusSummary();
          options.onFailure?.(failure);
        },
      },
    );
  }

  function onInvalid() {
    setFormError(null);
    focusSummary();
  }

  return {
    onSubmit: (event?: BaseSyntheticEvent) =>
      void form.handleSubmit(onValid, onInvalid)(event),
    pending: form.formState.isSubmitting || leaving,
    formError,
    focusRequest,
  };
}
