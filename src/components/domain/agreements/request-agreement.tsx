"use client";

/**
 * "Zatražite ugovor" (D9-A3; matrix: agreement.request — every buyer member; decision 012 §3): the button and
 * its short dialog. Used in the cart's supplier group (ModeOptions) and on the product page (ContractBlock).
 *
 * The form is exactly `requestAgreementSchema`: the supplier (given by the page, never typed) and one optional
 * note of at most 500 characters. One optional field, so plain state instead of React Hook Form; the limit is
 * the textarea's `maxLength`, and the server validates again.
 *
 * After the request is sent the page is rendered again (`router.refresh()`): the cart and the product page
 * read the contract state on the server, so they then show "Zahtjev poslat" instead of this button — which is
 * also what stops a second request. If the server says the page was stale (a colleague already asked: 409
 * AGREEMENT_ALREADY_OPEN; the supplier is gone: 404) the dialog closes, the reason stays in a toast until it
 * is dismissed, and the page is read again. Any other failure is shown inside the dialog.
 *
 * In both of those cases the button that opened the dialog is gone on the new page, so the dialog returns focus
 * to something near it that stays (`focusAfterClose`, D20-A1): in the cart the supplier's available purchase mode,
 * on the product page the contract section (`data-focus-after`), else the page's heading.
 */
import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { pageHeading } from "@/components/domain/focus-targets";
import { Field } from "@/components/domain/form/field";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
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
import {
  agreementFailure,
  type AgreementErrorKey,
} from "@/lib/agreements/errors";
import { requestAgreementAction } from "@/server/actions/agreements";

/** `requestAgreementSchema`: the note's limit. */
const NOTE_MAX = 500;

export function RequestAgreement({
  supplierOrgId,
  supplierName,
}: {
  supplierOrgId: string;
  supplierName: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<AgreementErrorKey | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Looked up now, while the button is still there: the new page may arrive before the dialog has closed. */
  const survivor = () => {
    const near =
      button.current
        ?.closest('[role="radiogroup"]')
        ?.querySelector<HTMLElement>('[role="radio"]:not(:disabled)') ??
      button.current?.closest<HTMLElement>("[data-focus-after]");
    return () => (near?.isConnected ? near : pageHeading());
  };
  const { submit, pending } = useActionSubmit(requestAgreementAction, {
    onSuccess() {
      focusAfterClose(survivor());
      setOpen(false);
      setNote("");
      notify.success(t("agreements.request.sent", { name: supplierName }));
      router.refresh();
    },
    onFailure(failure) {
      const { key, stale } = agreementFailure(failure);
      if (stale) {
        focusAfterClose(survivor());
        setOpen(false);
        notify.error(t(key));
        router.refresh();
        return;
      }
      setError(key);
    },
  });

  function change(next: boolean) {
    if (pending) return;
    setError(null);
    setOpen(next);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    void submit({ supplierOrgId, buyerNote: note });
  }

  return (
    <>
      <Button ref={button} type="button" onClick={() => change(true)}>
        {t("agreements.request.button")}
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent closeLabel={t("agreements.request.cancel")}>
          <form onSubmit={onSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>
                {t("agreements.request.title", { name: supplierName })}
              </DialogTitle>
              <DialogDescription>
                {t("agreements.request.description")}
              </DialogDescription>
            </DialogHeader>
            <Field
              id={noteId}
              label={t("agreements.request.note.label")}
              help={t("agreements.request.note.help", { max: NOTE_MAX })}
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
              <Button
                type="button"
                onClick={() => change(false)}
                disabled={pending}
              >
                {t("agreements.request.cancel")}
              </Button>
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                    />
                    {t("agreements.request.submitting")}
                  </>
                ) : (
                  t("agreements.request.submit")
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
