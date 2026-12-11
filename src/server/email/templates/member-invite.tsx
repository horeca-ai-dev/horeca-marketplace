/**
 * The invitation of a new colleague (S7-B1, ADR 020): the owner invited the person into the company; they set a first
 * password through the link and then log in. Same shape as the supplier's invitation; the link comes in from the
 * processor.
 */
import { APP_LOCALE } from "@/i18n/config";
import { Button, Link, render, Text } from "@react-email/components";
import { emailTranslator, type EmailTranslator } from "../translator";
import { EmailLayout, emailColors, emailText } from "./base-layout";

export type MemberInviteEmailProps = {
  name: string;
  company: string;
  email: string;
  url: string;
  days: number;
  t: EmailTranslator;
};

export function MemberInviteEmail({
  name,
  company,
  email,
  url,
  days,
  t,
}: MemberInviteEmailProps) {
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={t("memberInvite.preview", { company })}
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("memberInvite.greeting", { name })}
        <br />
        {t("memberInvite.intro", { company })}
      </Text>
      <Text style={emailText}>{t("memberInvite.action")}</Text>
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
        {t("memberInvite.button")}
      </Button>
      <Text style={{ ...emailText, margin: "24px 0 8px" }}>
        {t("memberInvite.linkHelp")}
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
      <Text style={emailText}>{t("memberInvite.validity", { days })}</Text>
      <Text style={{ ...emailText, color: emailColors.muted, margin: 0 }}>
        {t("memberInvite.loginHint", { email })}
      </Text>
    </EmailLayout>
  );
}

export async function renderMemberInvite(
  input: Omit<MemberInviteEmailProps, "t">,
): Promise<{ subject: string; html: string; text: string }> {
  const t = emailTranslator();
  const element = <MemberInviteEmail {...input} t={t} />;
  return {
    subject: t("memberInvite.subject", { company: input.company }),
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
