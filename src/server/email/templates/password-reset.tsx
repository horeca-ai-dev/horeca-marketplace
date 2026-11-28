/**
 * The password-reset e-mail (D6-B3). `renderPasswordReset` gives what `sendEmail` needs: subject, HTML and a plain
 * text version (clients that block HTML show it; spam filters like it). The link comes in from the processor — the
 * template does not know how it is built and never sees the token on its own.
 */
import { APP_LOCALE } from "@/i18n/config";
import { Button, Link, render, Text } from "@react-email/components";
import { emailTranslator, type EmailTranslator } from "../translator";
import { EmailLayout, emailColors, emailText } from "./base-layout";

export type PasswordResetEmailProps = {
  name: string;
  url: string;
  t: EmailTranslator;
};

export function PasswordResetEmail({ name, url, t }: PasswordResetEmailProps) {
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={t("passwordReset.preview")}
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("passwordReset.greeting", { name })}
        <br />
        {t("passwordReset.intro")}
      </Text>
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
        {t("passwordReset.button")}
      </Button>
      <Text style={{ ...emailText, margin: "24px 0 8px" }}>
        {t("passwordReset.linkHelp")}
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
      <Text style={emailText}>{t("passwordReset.validity")}</Text>
      <Text style={{ ...emailText, color: emailColors.muted, margin: 0 }}>
        {t("passwordReset.ignore")}
      </Text>
    </EmailLayout>
  );
}

export async function renderPasswordReset(input: {
  name: string;
  url: string;
}): Promise<{ subject: string; html: string; text: string }> {
  const t = emailTranslator();
  const element = (
    <PasswordResetEmail name={input.name} url={input.url} t={t} />
  );
  return {
    subject: t("passwordReset.subject"),
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
