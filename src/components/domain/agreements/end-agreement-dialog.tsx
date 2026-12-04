"use client";

/**
 * „Okončajte ugovor" — the confirmation before an owner ends an active contract (D12-A3; matrix: agreement.end — the
 * owner of either side). Used from the row "⋯" menu of an active contract on /buyer/contracts and
 * /supplier/contracts; the page shows the entry only when `can(actor, "agreement.end")`, and the server checks again.
 *
 * A copy of the reject dialog (supplier/contracts/decide-dialog.tsx) without fields: ending takes nothing but the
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
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  mapAgreementActionError,
  type AgreementErrorKey,
} from "@/lib/agreements/errors";
import { loadPage } from "@/lib/auth/load-page";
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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AgreementErrorKey | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    const result = await endAgreementAction({
      agreementId: target.agreementId,
    }).catch(() => undefined);
    if (result?.data) {
      notify.success(t("agreements.end.done", { name: target.name }));
      onClose();
      router.refresh();
      return;
    }
    const failure = mapAgreementActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/login");
      return;
    }
    setPending(false);
    if (failure.stale) {
      notify.error(t(failure.key));
      onClose();
      router.refresh();
      return;
    }
    setError(failure.key);
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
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
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={t("cancel")}>
        {target ? (
          <EndForm target={target} side={side} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
