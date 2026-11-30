/**
 * The two contract e-mails (D8-B4, decision 012 §3): a buyer's request → the supplier; the supplier's decision →
 * the buyer. Both go to the receiving company's contact e-mail; the processor (`jobs/email-send.ts`) reads the
 * contract and passes in plain values — names and notes are user input and are escaped by React like any text.
 */
import { APP_LOCALE } from "@/i18n/config";
import { Button, Link, render, Text } from "@react-email/components";
import type { ReactElement } from "react";
import { emailTranslator, type EmailTranslator } from "../translator";
import { EmailLayout, emailColors, emailText } from "./base-layout";

type Rendered = { subject: string; html: string; text: string };

export type AgreementRequestedEmailProps = {
  buyerName: string;
  buyerNote: string | null;
  url: string;
  t: EmailTranslator;
};

export function AgreementRequestedEmail({
  buyerName,
  buyerNote,
  url,
  t,
}: AgreementRequestedEmailProps) {
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={t("agreement.requested.preview", { buyer: buyerName })}
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("agreement.greeting")}
        <br />
        {t("agreement.requested.intro", { buyer: buyerName })}
      </Text>
      <Note label={t("agreement.requested.buyerNote")} note={buyerNote} />
      <Text style={emailText}>{t("agreement.requested.action")}</Text>
      <Action label={t("agreement.requested.button")} url={url} t={t} />
    </EmailLayout>
  );
}

export type AgreementDecidedEmailProps = {
  supplierName: string;
  accepted: boolean;
  paymentTermDays: number | null;
  supplierNote: string | null;
  url: string;
  t: EmailTranslator;
};

export function AgreementDecidedEmail({
  supplierName,
  accepted,
  paymentTermDays,
  supplierNote,
  url,
  t,
}: AgreementDecidedEmailProps) {
  const values = { supplier: supplierName };
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={
        accepted
          ? t("agreement.decided.acceptedPreview")
          : t("agreement.decided.rejectedPreview")
      }
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("agreement.greeting")}
        <br />
        {accepted
          ? t("agreement.decided.acceptedIntro", values)
          : t("agreement.decided.rejectedIntro", values)}
      </Text>
      {accepted && paymentTermDays !== null ? (
        <Text style={emailText}>
          {t("agreement.decided.paymentTerm", { days: paymentTermDays })}
        </Text>
      ) : null}
      <Note label={t("agreement.decided.supplierNote")} note={supplierNote} />
      <Action label={t("agreement.decided.button")} url={url} t={t} />
    </EmailLayout>
  );
}

/** A note the other side wrote, if any — shown as written, line breaks kept. */
function Note({ label, note }: { label: string; note: string | null }) {
  if (!note) return null;
  return (
    <Text style={emailText}>
      <strong>{label}</strong>
      <br />
      <span style={{ whiteSpace: "pre-line" }}>{note}</span>
    </Text>
  );
}

/** The one primary button, and the same link as text for clients that block buttons. */
function Action({
  label,
  url,
  t,
}: {
  label: string;
  url: string;
  t: EmailTranslator;
}) {
  return (
    <>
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
        {label}
      </Button>
      <Text style={{ ...emailText, margin: "24px 0 8px" }}>
        {t("agreement.linkHelp")}
      </Text>
      <Text
        style={{
          ...emailText,
          fontSize: "13px",
          lineHeight: "20px",
          wordBreak: "break-all",
          margin: 0,
        }}
      >
        <Link href={url} style={{ color: emailColors.primary }}>
          {url}
        </Link>
      </Text>
    </>
  );
}

async function rendered(
  subject: string,
  element: ReactElement,
): Promise<Rendered> {
  return {
    subject,
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}

export function renderAgreementRequested(input: {
  buyerName: string;
  buyerNote: string | null;
  url: string;
}): Promise<Rendered> {
  const t = emailTranslator();
  return rendered(
    t("agreement.requested.subject", { buyer: input.buyerName }),
    <AgreementRequestedEmail {...input} t={t} />,
  );
}

export function renderAgreementDecided(input: {
  supplierName: string;
  accepted: boolean;
  paymentTermDays: number | null;
  supplierNote: string | null;
  url: string;
}): Promise<Rendered> {
  const t = emailTranslator();
  const values = { supplier: input.supplierName };
  return rendered(
    input.accepted
      ? t("agreement.decided.acceptedSubject", values)
      : t("agreement.decided.rejectedSubject", values),
    <AgreementDecidedEmail {...input} t={t} />,
  );
}
