"use client";

/**
 * „Zatvorite zahtjev" — the buyer closes its own open RFQ (S5-A2; ADR 019 §4; matrix: rfq.close): no more quotes,
 * and the quotes not accepted become rejected. It cannot be reopened, so the secondary button in the page header
 * only opens a confirmation; the solid red button lives inside it (DESIGN.md → Button).
 *
 * After the close the page is read again (`router.refresh()`): the badge says „Zatvoren" and this button is gone.
 * If the RFQ changed meanwhile (409 RFQ_CLOSED — closed in another tab or by an accept — or 404) the dialog
 * closes, the reason stays in a toast and the page is read again. Any other failure is shown inside the dialog.
 * A copy of EndAgreementDialog.
 */
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { pageHeading } from "@/components/domain/focus-targets";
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
import { rfqFailure, type RfqErrorKey } from "@/lib/rfq/errors";
import { closeRfqAction } from "@/server/actions/rfq";

function CloseForm({
  rfqId,
  title,
  onClose,
}: {
  rfqId: string;
  title: string;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<RfqErrorKey | null>(null);
  const { submit, pending } = useActionSubmit(closeRfqAction, {
    onSuccess() {
      notify.success(t("rfq.close.done"));
      // „Zatvorite zahtjev" is gone once the request is closed.
      focusAfterClose(pageHeading);
      onClose();
      router.refresh();
      // The dialog closes with this form in it: the button stays pending until it is gone.
      return "leaving";
    },
    onFailure(failure) {
      const { key, stale } = rfqFailure(failure);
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
    void submit({ rfqId });
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("rfq.close.title", { title })}</DialogTitle>
        <DialogDescription>{t("rfq.close.description")}</DialogDescription>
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
          {t("rfq.close.cancel")}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? (
            <>
              <span
                aria-hidden="true"
                className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
              {t("rfq.close.submitting")}
            </>
          ) : (
            t("rfq.close.submit")
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CloseRfq({ rfqId, title }: { rfqId: string; title: string }) {
  const t = useTranslations("rfq.close");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        {t("open")}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !next && setOpen(false)}>
        <DialogContent closeLabel={t("cancel")}>
          {open ? (
            <CloseForm
              rfqId={rfqId}
              title={title}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
