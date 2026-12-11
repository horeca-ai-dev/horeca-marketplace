"use client";

/**
 * "Pozovite člana" (S7-A1, ADR 020; matrix: member.invite — the owner only): a two-field form and, after a
 * successful invitation, the set-password link in its place.
 *
 * THE LINK IS SHOWN ONCE. `inviteMemberAction` answers it once; here it lives in ONE place — the `invited` state
 * of this dialog — and nowhere else:
 *   - never in the URL, never in sessionStorage, localStorage or a cookie, never logged;
 *   - closing the dialog unmounts it (the view mounts it only while open), and so does leaving the page;
 *   - `pagehide` clears the state, so the browser's back/forward cache cannot bring the page back with the link;
 *   - no read returns it: `listMembers` answers only until when it is valid.
 * What this cannot hide, by design: the same link is in the person's e-mail, and its token is in the database until
 * it is used, expires or the invitation is cancelled (S7-B1).
 *
 * The form is validated with the contract's own schema (`inviteMemberSchema`), in the browser and again on the
 * server. A taken e-mail (409 EMAIL_TAKEN) goes on its field. The dialog cannot be closed while the request runs:
 * its answer is the only time the link is shown here.
 */
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { flushSync } from "react-dom";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { ErrorSummary } from "@/components/domain/form/error-summary";
import { TextField } from "@/components/domain/form/text-field";
import { useActionForm } from "@/components/domain/form/use-action-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { invalidPaths, TAKEN } from "@/lib/auth/form-errors";
import {
  MEMBER_FIELDS,
  memberFailure,
  memberFieldErrorKey,
  type MemberField,
} from "@/lib/members/form-errors";
import { inviteMemberSchema } from "@/lib/schemas/member";
import { inviteMemberAction } from "@/server/actions/members";
import { InvitedLinkOnce, type InvitedView } from "./invited-link-once";

type FormValues = z.input<typeof inviteMemberSchema>;
type FormOutput = z.output<typeof inviteMemberSchema>;

const fieldId = (name: MemberField) => `invite-${name}`;

export function InviteMemberDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const [invited, setInvited] = useState<InvitedView | null>(null);

  // The page is being left or frozen (back/forward cache): forget the link now, before the browser keeps the page.
  useEffect(() => {
    if (!invited) return;
    const forget = () => flushSync(onClose);
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, [invited, onClose]);

  const form = useForm<FormValues, unknown, FormOutput>({
    resolver: zodResolver(inviteMemberSchema),
    mode: "onBlur",
    // Focus goes to the error summary instead of the first invalid field.
    shouldFocusError: false,
    defaultValues: { name: "", email: "" },
  });
  const { onSubmit, pending, formError, focusRequest } = useActionForm(
    inviteMemberAction,
    form,
    {
      onSuccess(data, input) {
        // The one place the link goes: this dialog's state (see the top of the file).
        setInvited({
          name: input.name,
          email: input.email.toLowerCase(),
          setPasswordUrl: data.setPasswordUrl,
          setPasswordExpiresAt: data.setPasswordExpiresAt,
        });
        // The new row appears in the table behind the dialog.
        router.refresh();
      },
      formMessage: (failure) => memberFailure(failure).key,
      fieldMap: { EMAIL_TAKEN: { path: "email", type: TAKEN } },
      invalidFields: (_failure, values) =>
        invalidPaths(inviteMemberSchema, values)
          .filter((path): path is MemberField =>
            (MEMBER_FIELDS as readonly string[]).includes(path),
          )
          .map((path) => ({ path })),
    },
  );

  const errorText = (name: MemberField) => {
    const error = form.formState.errors[name];
    if (!error) return undefined;
    return t(memberFieldErrorKey(name, form.getValues(name), error.type));
  };
  const bind = (name: MemberField) => ({
    id: fieldId(name),
    error: errorText(name),
    ...form.register(name),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        closeLabel={
          invited ? t("members.invited.close") : t("members.invite.cancel")
        }
      >
        {invited ? (
          <InvitedLinkOnce {...invited} onClose={onClose} />
        ) : (
          <form
            // No JS yet (slow or failed bundle): a native submit must never put fields in the URL.
            method="post"
            noValidate
            onSubmit={onSubmit}
            className="grid gap-4"
          >
            <DialogHeader>
              <DialogTitle>{t("members.invite.title")}</DialogTitle>
              <DialogDescription>
                {t("members.invite.description")}
              </DialogDescription>
            </DialogHeader>
            <ErrorSummary
              focusRequest={focusRequest}
              title={t("auth.errors.summaryTitle")}
              message={formError ? t(formError) : undefined}
              items={MEMBER_FIELDS.flatMap((name) => {
                const text = errorText(name);
                return text ? [{ id: fieldId(name), text }] : [];
              })}
            />
            {/* Somebody else's data: the browser must not offer the owner's own name and address. */}
            <TextField
              {...bind("name")}
              label={t("auth.fields.name.label")}
              autoComplete="off"
              required
              // Not `disabled`: React Hook Form drops a disabled field's value.
              readOnly={pending}
            />
            <TextField
              {...bind("email")}
              label={t("auth.fields.email.label")}
              type="email"
              autoComplete="off"
              required
              // Not `disabled`: React Hook Form drops a disabled field's value.
              readOnly={pending}
            />
            <DialogFooter>
              <Button type="button" onClick={onClose} disabled={pending}>
                {t("members.invite.cancel")}
              </Button>
              <Button type="submit" variant="primary" disabled={pending}>
                {pending ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                    />
                    {t("members.invite.submitting")}
                  </>
                ) : (
                  t("members.invite.submit")
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
