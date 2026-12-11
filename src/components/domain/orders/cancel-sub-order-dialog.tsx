"use client";

/**
 * „Otkažite" — the dialog that asks for the reason before a sub-order is cancelled (D12-A1; matrix: subOrder.cancel;
 * contract: `transitionSubOrderSchema`, event `cancel`, reason 1–500 characters). Opened by SubOrderActions for the
 * supplier, the buyer and the platform alike; who may cancel when is the state machine's, and the server checks again.
 *
 * A copy of the contract dialogs (dobavljac/ugovori/decide-dialog.tsx): the reason is checked with the same schema
 * before it is sent; the solid red button is the dialog's one action (a destructive button lives only inside a
 * confirmation, DESIGN.md → Button).
 *
 * After the cancellation the page is read again (`onDone`), so the panel and the list show „Otkazano". If the
 * sub-order changed meanwhile (409 with a stale reason, or 404) the dialog closes, the text stays in a toast and the
 * page is read again. Anything else — also 409 PAYMENT_PENDING, where nothing on the page is wrong — is shown inside
 * the dialog, and the typed reason is kept.
 */
import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Field } from "@/components/domain/form/field";
import { byId } from "@/components/domain/focus-targets";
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
import { Textarea } from "@/components/ui/textarea";
import { loadPage } from "@/lib/auth/load-page";
import {
  mapTransitionActionError,
  type TransitionErrorKey,
} from "@/lib/orders/sub-order-actions";
import { transitionSubOrderSchema } from "@/lib/schemas/order";
import { transitionSubOrderAction } from "@/server/actions/orders";

/** `transitionSubOrderSchema`: the reason's limit. */
const REASON_MAX = 500;

export type CancelTarget = {
  subOrderId: string;
  /** `ORD-2026-000123-1` */
  number: string;
};

type Wording = "supplier" | "part";

/** Mounted while the dialog is open, so every opening starts empty. */
function CancelForm({
  target,
  wording,
  onClose,
  onDone,
}: {
  target: CancelTarget;
  wording: Wording;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations();
  const id = useId();
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TransitionErrorKey | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    const input = transitionSubOrderSchema.safeParse({
      subOrderId: target.subOrderId,
      event: "cancel",
      reason,
    });
    if (!input.success) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setPending(true);
    const result = await transitionSubOrderAction(input.data).catch(
      () => undefined,
    );
    if (result?.data) {
      notify.success(
        t("subOrderActions.cancel.done", { number: target.number }),
      );
      // A cancelled sub-order offers no buttons: focus goes to its card's heading (buyer, admin) or to the
      // panel's title (supplier).
      focusAfterClose(
        () =>
          byId(`sub-order-${target.subOrderId}`) ??
          document.querySelector<HTMLElement>('[data-slot="sheet-title"]'),
      );
      onClose();
      onDone();
      return;
    }
    const failure = mapTransitionActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    setPending(false);
    if (failure.stale) {
      notify.error(t(failure.key));
      onClose();
      onDone();
      return;
    }
    setError(failure.key);
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="grid gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          {t(`subOrderActions.cancel.title.${wording}`, {
            number: target.number,
          })}
        </DialogTitle>
        <DialogDescription>
          {t("subOrderActions.cancel.description")}
        </DialogDescription>
      </DialogHeader>
      <Field
        id={`${id}-reason`}
        label={t("subOrderActions.cancel.reason.label")}
        help={t("subOrderActions.cancel.reason.help", { max: REASON_MAX })}
        error={
          invalid
            ? t("subOrderActions.cancel.reason.invalid", { max: REASON_MAX })
            : undefined
        }
      >
        {(control) => (
          <Textarea
            {...control}
            value={reason}
            required
            maxLength={REASON_MAX}
            disabled={pending}
            onChange={(event) => setReason(event.target.value)}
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
          {t("subOrderActions.cancel.back")}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? (
            <>
              <span
                aria-hidden="true"
                className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
              {t("subOrderActions.cancel.submitting")}
            </>
          ) : (
            t("subOrderActions.cancel.submit")
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CancelSubOrderDialog({
  target,
  wording,
  onClose,
  onDone,
}: {
  /** The sub-order to cancel; null = the dialog is closed. */
  target: CancelTarget | null;
  /** `supplier`: „porudžbina" (its whole sub-order); `part`: „dio porudžbine" (the buyer's and the admin's view). */
  wording: Wording;
  onClose: () => void;
  /** The sub-order was cancelled, or the page turned out to be stale: read it again. */
  onDone: () => void;
}) {
  const t = useTranslations("subOrderActions.cancel");
  // The form stays while the dialog fades out (otherwise it shrank to an empty box for 200 ms).
  const shown = useLast(target);
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent closeLabel={t("back")}>
        {shown ? (
          <CancelForm
            target={shown}
            wording={wording}
            onClose={onClose}
            onDone={onDone}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
