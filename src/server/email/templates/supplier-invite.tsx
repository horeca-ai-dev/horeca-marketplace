/**
 * The new supplier's invitation (D16-B0): the platform admin created the company and its owner, who sets a first
 * password through the link. Same shape as the password-reset e-mail; the link comes in from the processor.
 */
import { APP_LOCALE } from "@/i18n/config";
import { Button, Link, render, Text } from "@react-email/components";
import { emailTranslator, type EmailTranslator } from "../translator";
import { EmailLayout, emailColors, emailText } from "./base-layout";

export type SupplierInviteEmailProps = {
  name: string;
  company: string;
  email: string;
  url: string;
  days: number;
  t: EmailTranslator;
};

export function SupplierInviteEmail({
  name,
  company,
  email,
  url,
  days,
  t,
}: SupplierInviteEmailProps) {
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={t("supplierInvite.preview")}
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("supplierInvite.greeting", { name })}
        <br />
        {t("supplierInvite.intro", { company })}
      </Text>
      <Text style={emailText}>{t("supplierInvite.action")}</Text>
      <Button
        href={url}
        style={{
          backgroundColor: emailColors.primary,
          color: emailColors.primaryForeground,
          fontSize: "16px",
          fontWeight: 600,
          textDecoration: "none",
          borderRadius: "6px",
          padding: "12px 20px",
          display: "inline-block",
        }}
      >
        {t("supplierInvite.button")}
      </Button>
      <Text style={{ ...emailText, margin: "24px 0 8px" }}>
        {t("supplierInvite.linkHelp")}
      </Text>
      <Text
        style={{
          ...emailText,
          fontSize: "13px",
          lineHeight: "20px",
          wordBreak: "break-all",
          margin: "0 0 16px",
        }}
      >
        <Link href={url} style={{ color: emailColors.primary }}>
          {url}
        </Link>
      </Text>
      <Text style={emailText}>{t("supplierInvite.validity", { days })}</Text>
      <Text style={{ ...emailText, color: emailColors.muted, margin: 0 }}>
        {t("supplierInvite.loginHint", { email })}
      </Text>
    </EmailLayout>
  );
}

export async function renderSupplierInvite(
  input: Omit<SupplierInviteEmailProps, "t">,
): Promise<{ subject: string; html: string; text: string }> {
  const t = emailTranslator();
  const element = <SupplierInviteEmail {...input} t={t} />;
  return {
    subject: t("supplierInvite.subject"),
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
