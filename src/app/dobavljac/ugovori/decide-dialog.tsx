"use client";

/**
 * "Prihvatite" / "Odbijte" a contract request (D9-A3; matrix: agreement.accept / .reject).
 *
 * The fields are exactly the schemas' (src/lib/schemas/agreement.ts): accepting takes an optional payment
 * term in days (0–365, informational — the platform collects nothing in direct mode) and an optional note;
 * rejecting takes the optional note only. The note goes to the buyer in the decision e-mail. The input is
 * checked with the same schema before it is sent, and the server validates again.
 *
 * The buyer's note is shown in full here. The solid button is the dialog's one action: green for accept,
 * red for reject — a destructive button lives only inside a confirmation (DESIGN.md → Button).
 *
 * After the decision the list is read again (`router.refresh()`), so the row shows its new status. If someone else
 * decided first (409 AGREEMENT_STATE_INVALID, or 404) the dialog closes, the reason stays in a toast and
 * the list is read again. Any other failure is shown inside the dialog.
 */
import { useId, useState, type FormEvent } from "react";
import type { z } from "zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Field } from "@/components/domain/form/field";
import { TextField } from "@/components/domain/form/text-field";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { rowLink } from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  focusAfterClose,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { ContractRow } from "@/lib/agreements/contract-row";
import {
  agreementFailure,
  type AgreementErrorKey,
} from "@/lib/agreements/errors";
import { acceptAgreementSchema } from "@/lib/schemas/agreement";
import {
  acceptAgreementAction,
  rejectAgreementAction,
} from "@/server/actions/agreements";

export type Decision = "accept" | "reject";
type Target = { request: ContractRow; decision: Decision };
/** What is sent: the accept schema's output, or the reject action's two fields. */
type DecisionInput =
  | { decision: "accept"; input: z.output<typeof acceptAgreementSchema> }
  | {
      decision: "reject";
      input: { agreementId: string; supplierNote: string };
    };

/** `acceptAgreementSchema` / `rejectAgreementSchema`: the note's limit. */
const NOTE_MAX = 500;

/** The form of one decision. Mounted while the dialog is open, so every opening starts empty. */
function DecideForm({
  request,
  decision,
  onClose,
}: Target & { onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const id = useId();
  const [term, setTerm] = useState("");
  const [note, setNote] = useState("");
  const [termInvalid, setTermInvalid] = useState(false);
  const [termUnreadable, setTermUnreadable] = useState(false);
  const [error, setError] = useState<AgreementErrorKey | null>(null);
  const { submit, pending } = useActionSubmit(
    (sent: DecisionInput) =>
      sent.decision === "accept"
        ? acceptAgreementAction(sent.input)
        : rejectAgreementAction(sent.input),
    {
      onSuccess() {
        notify.success(
          t(`agreements.decide.${decision}.done`, { name: request.buyerName }),
        );
        // The decided row loses „Prihvatite" and its menu: focus goes to the row's link.
        focusAfterClose(() => rowLink(request.id));
        onClose();
        router.refresh();
        // The dialog closes with this form in it: the button stays pending until it is gone.
        return "leaving";
      },
      onFailure(failure) {
        const { key, stale } = agreementFailure(failure);
        if (stale) {
          notify.error(t(key));
          onClose();
          router.refresh();
          return;
        }
        setError(key);
      },
    },
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setTermInvalid(false);

    if (decision === "reject") {
      void submit({
        decision,
        input: { agreementId: request.id, supplierNote: note },
      });
      return;
    }
    // "" = not stated. Anything else must be a whole number the schema accepts (0–365).
    const input = acceptAgreementSchema.safeParse({
      agreementId: request.id,
      paymentTermDays: term.trim() === "" ? null : Number(term),
      supplierNote: note,
    });
    // An invalid term is refused here, before the submit: it never takes the lock.
    if (!input.success || termUnreadable) {
      setTermInvalid(true);
      return;
    }
    void submit({ decision, input: input.data });
  }

  return (
    <form
      // Our own message for the term (min / max / whole days), not the browser's bubble in its language.
      noValidate
      onSubmit={onSubmit}
      className="grid gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          {t(`agreements.decide.${decision}.title`, {
            name: request.buyerName,
          })}
        </DialogTitle>
        <DialogDescription>
          {t(`agreements.decide.${decision}.description`)}
        </DialogDescription>
      </DialogHeader>
      <dl className="text-sm">
        <dt className="font-medium">{t("agreements.decide.buyerNote")}</dt>
        <dd className="mt-1 break-words whitespace-pre-line text-muted-foreground">
          {request.buyerNote ?? t("agreements.inbox.noNote")}
        </dd>
      </dl>
      {decision === "accept" ? (
        <TextField
          id={`${id}-term`}
          label={t("agreements.decide.term.label")}
          help={t("agreements.decide.term.help")}
          error={termInvalid ? t("agreements.decide.term.invalid") : undefined}
          type="number"
          inputMode="numeric"
          min={0}
          max={365}
          step={1}
          value={term}
          disabled={pending}
          onChange={(event) => {
            setTerm(event.target.value);
            // A number field reports "" for text it cannot read ("abc"): that is not "not stated".
            setTermUnreadable(event.target.validity.badInput);
          }}
        />
      ) : null}
      <Field
        id={`${id}-note`}
        label={t("agreements.decide.note.label")}
        help={t("agreements.decide.note.help", { max: NOTE_MAX })}
      >
        {(control) => (
          <Textarea
            {...control}
            value={note}
            maxLength={NOTE_MAX}
            disabled={pending}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      {error ? (
        <p
          role="alert"
          className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
        >
          {t(error)}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" onClick={onClose} disabled={pending}>
          {t("agreements.decide.cancel")}
        </Button>
        <Button
          type="submit"
          variant={decision === "accept" ? "primary" : "destructive"}
          disabled={pending}
        >
          {pending ? (
            <>
              <span
                aria-hidden="true"
                className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
              {t("agreements.decide.submitting")}
            </>
          ) : (
            t(`agreements.decide.${decision}.submit`)
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DecideDialog({
  target,
  onClose,
}: {
  /** The request and what to do with it; null = the dialog is closed. */
  target: Target | null;
  onClose: () => void;
}) {
  const t = useTranslations("agreements.decide");
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={t("cancel")}>
        {target ? <DecideForm {...target} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
