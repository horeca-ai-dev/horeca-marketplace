/**
 * Pieces several e-mails share (D8-A2). Like the layout, they take already-translated strings.
 */
import { Button, Link, Text } from "@react-email/components";
import { emailColors, emailText } from "./base-layout";

/** The one primary button (DESIGN.md: one per e-mail), and the same link as text for clients that block buttons. */
export function EmailAction({
  label,
  url,
  linkHelp,
}: {
  label: string;
  url: string;
  linkHelp: string;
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
      <Text style={{ ...emailText, margin: "24px 0 8px" }}>{linkHelp}</Text>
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
