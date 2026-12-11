"use client";

/**
 * „Okončajte ugovor" — the confirmation before an owner ends an active contract (D12-A3; matrix: agreement.end — the
 * owner of either side). Used from the row "⋯" menu of an active contract on /kupac/ugovori and
 * /dobavljac/ugovori; the page shows the entry only when `can(actor, "agreement.end")`, and the server checks again.
 *
 * A copy of the reject dialog (dobavljac/ugovori/decide-dialog.tsx) without fields: ending takes nothing but the
 * contract (`endAgreementSchema`). The solid red button is the dialog's one action — a destructive button lives only
 * inside a confirmation (DESIGN.md → Button). The text says what changes for the side that reads it.
 *
 * After the end the list is read again (`router.refresh()`), so the row shows „Okončan". If the contract changed
 * meanwhile (409 AGREEMENT_STATE_INVALID, or 404) the dialog closes, the reason stays in a toast and the list is read
 * again. Any other failure is shown inside the dialog.
 */
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { rowLink } from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { useLast } from "@/components/domain/use-last";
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
import {
  agreementFailure,
  type AgreementErrorKey,
} from "@/lib/agreements/errors";
import { endAgreementAction } from "@/server/actions/agreements";

export type EndTarget = {
  agreementId: string;
  /** The other party's name. */
  name: string;
};

function EndForm({
  target,
  side,
  onClose,
}: {
  target: EndTarget;
  side: "buyer" | "supplier";
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<AgreementErrorKey | null>(null);
  const { submit, pending } = useActionSubmit(endAgreementAction, {
    onSuccess() {
      notify.success(t("agreements.end.done", { name: target.name }));
      // An ended contract has no row menu any more: focus goes to the row's link.
      focusAfterClose(() => rowLink(target.agreementId));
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
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    void submit({ agreementId: target.agreementId });
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>
          {t("agreements.end.title", { name: target.name })}
        </DialogTitle>
        <DialogDescription>
          {t(`agreements.end.description.${side}`)}
        </DialogDescription>
      </DialogHeader>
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
          {t("agreements.end.cancel")}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? (
            <>
              <span
                aria-hidden="true"
                className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
              {t("agreements.end.submitting")}
            </>
          ) : (
            t("agreements.end.submit")
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function EndAgreementDialog({
  target,
  side,
  onClose,
}: {
  /** The contract to end; null = the dialog is closed. */
  target: EndTarget | null;
  /** Whose screen it is: decides the sentence on what changes. */
  side: "buyer" | "supplier";
  onClose: () => void;
}) {
  const t = useTranslations("agreements.end");
  // The form stays while the dialog fades out (otherwise it shrank to an empty box for 200 ms).
  const shown = useLast(target);
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={t("cancel")}>
        {shown ? (
          <EndForm target={shown} side={side} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
