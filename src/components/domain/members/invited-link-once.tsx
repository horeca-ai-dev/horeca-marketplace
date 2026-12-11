"use client";

/**
 * The invited person's set-password link, shown once (S7-A1, ADR 020) — the members page's sibling of the admin's
 * SetPasswordLinkOnce (create supplier), inside the invite dialog instead of a page.
 *
 * The link arrives as a prop from the dialog's state (`invite-member-dialog.tsx`), where the rule "once" is kept.
 * This component only shows it: it writes it nowhere except, when the owner presses the button, to the clipboard.
 * Copying is the dialog's one green button now (the form and its submit are gone). Where the clipboard is not
 * available, the link is selected in its field and the text says to copy it by hand.
 */
import { useEffect, useRef, useState } from "react";
import { Copy, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { formatDate } from "@/lib/format";

export type InvitedView = {
  name: string;
  email: string;
  setPasswordUrl: string;
  /** ISO 8601. */
  setPasswordExpiresAt: string;
};

export function InvitedLinkOnce({
  name,
  email,
  setPasswordUrl,
  setPasswordExpiresAt,
  onClose,
}: InvitedView & { onClose: () => void }) {
  const t = useTranslations("members.invited");
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);

  // The form the owner was in is gone: the keyboard and the screen reader continue at the result.
  useEffect(() => heading.current?.focus(), []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(setPasswordUrl);
      setCopy("copied");
    } catch {
      field.current?.select();
      setCopy("failed");
    }
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle ref={heading} tabIndex={-1}>
          {t("title")}
        </DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {t("summary", { name, email })}
        </DialogDescription>
      </DialogHeader>
      <p className="flex items-start gap-2 rounded-md bg-attention-bg p-3 text-sm text-attention-text">
        <Icon icon={TriangleAlert} size={16} className="mt-0.5" />
        <span>{t("warning")}</span>
      </p>
      <TextField
        id="invited-set-password-link"
        ref={field}
        label={t("linkLabel")}
        help={t("handOver")}
        value={setPasswordUrl}
        readOnly
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
      />
      <p className="text-sm wrap-anywhere text-muted-foreground">
        {t("validity", { date: formatDate(new Date(setPasswordExpiresAt)) })}{" "}
        {t("emailed", { email })}
      </p>
      {/* Always in the page, so the announcement is read when the text arrives. */}
      <p role="status" className="min-h-5 text-sm">
        {copy === "copied" ? t("copied") : null}
        {copy === "failed" ? t("copyFailed") : null}
      </p>
      <DialogFooter>
        <Button type="button" onClick={onClose}>
          {t("close")}
        </Button>
        <Button type="button" variant="primary" onClick={() => void copyLink()}>
          <Icon icon={Copy} size={16} />
          {t("copy")}
        </Button>
      </DialogFooter>
    </div>
  );
}
