"use client";

/**
 * "Otkažite pozivnicu" confirmation (S7-A1; matrix: member.cancelInvitation — the owner only).
 *
 * The destructive button lives only here, inside the confirmation (DESIGN.md → Button). When the list on screen
 * turns out to be old — the person set a password meanwhile (409 MEMBER_ALREADY_ACTIVE) or the invitation is gone
 * (404) — the dialog closes, says why in a toast and the page is read again.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { pageHeading } from "@/components/domain/focus-targets";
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
  memberFailure,
  type MemberFormErrorKey,
} from "@/lib/members/form-errors";
import type { MemberRow } from "@/lib/members/member-row";
import { cancelInvitationAction } from "@/server/actions/members";

export function CancelInvitationDialog({
  member,
  onClose,
}: {
  /** The invitation to cancel; null = the dialog is closed. */
  member: MemberRow | null;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<MemberFormErrorKey | null>(null);
  // The name stays in the title while the dialog fades out.
  const name = useLast(member)?.name ?? "";

  const close = () => {
    setError(null);
    onClose();
  };
  const { submit, pending } = useActionSubmit(cancelInvitationAction, {
    onSuccess() {
      // The cancelled row takes its button with it.
      focusAfterClose(pageHeading);
      close();
      notify.success(t("members.cancel.cancelled", { name }));
      router.refresh();
    },
    onFailure(failure) {
      const { key, stale } = memberFailure(failure);
      if (stale && key) {
        close();
        notify.error(t(key));
        router.refresh();
        return;
      }
      setError(key);
    },
  });

  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => !open && !pending && close()}
    >
      <DialogContent closeLabel={t("members.cancel.keep")}>
        <DialogHeader>
          <DialogTitle>{t("members.cancel.title", { name })}</DialogTitle>
          <DialogDescription>
            {t("members.cancel.description")}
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
          <Button type="button" onClick={close} disabled={pending}>
            {t("members.cancel.keep")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || member === null}
            onClick={() => member && void submit({ userId: member.userId })}
          >
            {pending ? (
              <>
                <span
                  aria-hidden="true"
                  className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                />
                {t("members.cancel.cancelling")}
              </>
            ) : (
              t("members.cancel.confirm")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
