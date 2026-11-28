/**
 * The frame every e-mail shares (D6-B3): brand line, white card, footer. React Email renders it to table-based HTML
 * with inline styles (mail clients ignore classes and external CSS), so the colours below are the DESIGN.md tokens
 * written out as plain hex values. One green only (`primary`), as on screen.
 *
 * It takes already-translated strings: the layout knows nothing about catalogues or about which e-mail it frames.
 */
import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { CSSProperties, ReactNode } from "react";

/** DESIGN.md tokens: --surface, --background, --border, --foreground, --muted-foreground, --primary. */
export const emailColors = {
  surface: "#F4F7F5",
  background: "#FFFFFF",
  border: "#D3DBD6",
  foreground: "#16201B",
  muted: "#55625B",
  primary: "#1F6B4A",
  primaryForeground: "#FFFFFF",
} as const;

const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const emailText: CSSProperties = {
  fontFamily: FONT,
  fontSize: "16px",
  lineHeight: "24px",
  color: emailColors.foreground,
  margin: "0 0 16px",
};

export type EmailLayoutProps = {
  /** The language of the message (`<html lang>`). */
  lang: string;
  /** The grey line mail clients show next to the subject in the inbox list. */
  preview: string;
  brand: string;
  footer: string;
  children: ReactNode;
};

export function EmailLayout({
  lang,
  preview,
  brand,
  footer,
  children,
}: EmailLayoutProps) {
  return (
    <Html lang={lang}>
      <Head />
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: emailColors.surface,
          margin: 0,
          padding: "24px 0",
          fontFamily: FONT,
        }}
      >
        <Container
          style={{
            maxWidth: "560px",
            margin: "0 auto",
            padding: "0 16px",
          }}
        >
          <Text
            style={{
              ...emailText,
              fontSize: "18px",
              fontWeight: 600,
              color: emailColors.primary,
              margin: "0 0 16px",
            }}
          >
            {brand}
          </Text>
          <Section
            style={{
              backgroundColor: emailColors.background,
              border: `1px solid ${emailColors.border}`,
              borderRadius: "8px",
              padding: "24px",
            }}
          >
            {children}
          </Section>
          <Hr
            style={{ borderColor: emailColors.border, margin: "24px 0 16px" }}
          />
          <Text
            style={{
              ...emailText,
              fontSize: "13px",
              lineHeight: "20px",
              color: emailColors.muted,
            }}
          >
            {footer}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
