"use client";

/**
 * SetPasswordLinkOnce (DESIGN.md → Components; D16-A0): a new supplier's set-password link, shown once with a copy
 * button and the warning that it will not be shown again.
 *
 * The link arrives as a prop from the parent's state (`create-supplier.tsx`), where the rule "once" is kept. This
 * component only shows it: it writes it nowhere except, when the admin presses the button, to the clipboard.
 * Copying is the view's one green button. Where the clipboard is not available, the link is selected in its field
 * and the text says to copy it by hand.
 */
import { useEffect, useRef, useState } from "react";
import { Copy, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { formatDate } from "@/lib/format";

export type CreatedSupplierView = {
  company: string;
  ownerEmail: string;
  setPasswordUrl: string;
  /** ISO 8601. */
  setPasswordExpiresAt: string;
};

const LINK_ID = "set-password-link";

export function SetPasswordLinkOnce({
  company,
  ownerEmail,
  setPasswordUrl,
  setPasswordExpiresAt,
}: CreatedSupplierView) {
  const t = useTranslations("adminSuppliers.created");
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);

  // The form the admin was in is gone: the keyboard and the screen reader continue at the result.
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
    <section
      aria-labelledby="created-heading"
      className="flex max-w-xl flex-col gap-4"
    >
      <h2 id="created-heading" ref={heading} tabIndex={-1} className="text-xl">
        {t("title")}
      </h2>
      <p className="text-base wrap-anywhere">
        {t("summary", { company, email: ownerEmail })}
      </p>
      <p className="flex items-start gap-2 rounded-md bg-attention-bg p-3 text-sm text-attention-text">
        <Icon icon={TriangleAlert} size={16} className="mt-0.5" />
        <span>{t("warning")}</span>
      </p>
      <TextField
        id={LINK_ID}
        ref={field}
        label={t("linkLabel")}
        help={t("handOver")}
        value={setPasswordUrl}
        readOnly
        autoComplete="off"
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="primary" onClick={() => void copyLink()}>
          <Icon icon={Copy} size={16} />
          {t("copy")}
        </Button>
        <p role="status" className="text-sm">
          {copy === "copied" ? t("copied") : null}
          {copy === "failed" ? t("copyFailed") : null}
        </p>
      </div>
      <p className="max-w-[70ch] text-sm wrap-anywhere text-muted-foreground">
        {t("validity", { date: formatDate(new Date(setPasswordExpiresAt)) })}{" "}
        {t("emailed", { email: ownerEmail })} {t("expiredHint")}
      </p>
    </section>
  );
}
