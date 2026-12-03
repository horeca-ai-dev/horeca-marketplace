"use client";

/**
 * LedgerDialog (D11-A2): the short dialog form of the admin's ledger screens — the default commission rate, and
 * (next) recording a payout, a commission payment or an adjustment. Two or three fields each, so a dialog
 * (DESIGN.md: no modals for LONG forms) and plain state instead of React Hook Form, as "Zatražite ugovor".
 *
 * What every one of them must do the same way lives here:
 * - **One submit at a time.** While `onSubmit` runs, the submit button is disabled and shows a spinner and a changed
 *   label (DESIGN.md → States, "Pending action"); a ref refuses a second submit that arrives before React has drawn
 *   the disabled button (a double click, Enter twice). The domain's own checks stay the real guard (a payout above
 *   the balance is a 409) — this only keeps one click from becoming two entries.
 * - The dialog cannot be closed while the action runs (Esc, the overlay, "Odustanite"), so its answer is not lost.
 * - The dialog's submit is the view's one solid green button; the button that opens it is secondary.
 * - A failure that belongs to no field is shown above the buttons, `role="alert"`, in the admin's language.
 *
 * `children` gets `pending` to disable the fields while the action runs.
 */
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function LedgerDialog({
  open,
  onOpenChange,
  title,
  description,
  error,
  submitLabel,
  pendingLabel,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** A failure of the whole form, already translated; undefined = none. */
  error?: string;
  submitLabel: string;
  pendingLabel: string;
  /** Validates, calls the Server Action and handles its answer. Never called again before it settles. */
  onSubmit: () => Promise<void>;
  children: (pending: boolean) => ReactNode;
}) {
  const t = useTranslations("adminLedger.dialog");
  const [pending, setPending] = useState(false);
  const running = useRef(false);

  function change(next: boolean) {
    if (running.current) return;
    onOpenChange(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setPending(true);
    try {
      await onSubmit();
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent closeLabel={t("cancel")}>
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children(pending)}
          {error ? (
            <p
              role="alert"
              className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
            >
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              onClick={() => change(false)}
              disabled={pending}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? (
                <>
                  <span
                    aria-hidden="true"
                    className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                  />
                  {pendingLabel}
                </>
              ) : (
                submitLabel
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
