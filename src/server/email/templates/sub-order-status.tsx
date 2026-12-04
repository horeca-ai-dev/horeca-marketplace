/**
 * The status e-mail of one sub-order (D12-A1; sent by D12-B1): "sub-order-status-changed" — a sub-order was
 * confirmed, shipped, delivered or cancelled. One template, two readers:
 *   buyer     the buyer's company: which supplier's part of which order changed; on a cancellation who cancelled,
 *             why, and the refund to the card if there is one;
 *   supplier  the supplier's company: ITS sub-order only — never the order's number or the refund (decision 9.5: a
 *             supplier never reads `orders`; the card money is between the buyer and the platform).
 *
 * The processor passes plain values. Names and a person's reason are user input and are escaped by React like any
 * text. A reason the SYSTEM stored is a code (`SYSTEM_CANCEL_REASONS`) and is translated with the same catalogue
 * keys the screens use (`subOrderCancelReason`), so there is one wording.
 *
 * `by` only matters for a cancellation: confirm / ship / deliver are always the supplier's (sub-order-machine.ts).
 * No arithmetic (rule 7): `refundCents` is only formatted.
 */
import { APP_LOCALE } from "@/i18n/config";
import { formatMoney } from "@/lib/format";
import {
  SYSTEM_CANCEL_REASONS,
  type SubOrderEventBy,
} from "@/lib/schemas/order";
import { render, Text } from "@react-email/components";
import type { ReactElement } from "react";
import {
  emailTranslator,
  sharedTranslator,
  type EmailTranslator,
  type SharedTranslator,
} from "../translator";
import { EmailLayout, emailText } from "./base-layout";
import { EmailAction } from "./parts";

export type SubOrderStatusChangedInput = {
  /** Who reads the e-mail. */
  audience: "buyer" | "supplier";
  /** `ORD-2026-000123` — shown to the buyer only. */
  orderNumber: string;
  /** `ORD-2026-000123-1` */
  subOrderNumber: string;
  supplierName: string;
  buyerName: string;
  toStatus: "confirmed" | "shipped" | "delivered" | "cancelled";
  /** Who made the change (`system` = the worker). */
  by: SubOrderEventBy;
  /** A cancellation's reason: a person's text or a `SYSTEM_CANCEL_REASONS` code; `null` when not a cancellation. */
  reason: string | null;
  /** What goes back to the buyer's card, if anything — shown to the buyer only. */
  refundCents: number | null;
  /** The reader's own page of the (sub-)order. */
  url: string;
};

type Rendered = { subject: string; html: string; text: string };

/** The reason as the reader sees it: a system code in words, a person's text as written. */
function reasonText(reason: string, shared: SharedTranslator): string {
  const code = SYSTEM_CANCEL_REASONS.find((c) => c === reason);
  return code ? shared(`subOrderCancelReason.${code}`) : reason;
}

function subjectOf(input: SubOrderStatusChangedInput, t: EmailTranslator) {
  return input.audience === "buyer"
    ? t(`subOrderStatus.buyer.${input.toStatus}.subject`, {
        supplier: input.supplierName,
        number: input.subOrderNumber,
      })
    : t(`subOrderStatus.supplier.${input.toStatus}.subject`, {
        number: input.subOrderNumber,
      });
}

function introOf(input: SubOrderStatusChangedInput, t: EmailTranslator) {
  if (input.audience === "buyer") {
    const values = {
      supplier: input.supplierName,
      order: input.orderNumber,
      number: input.subOrderNumber,
    };
    return input.toStatus === "cancelled"
      ? t(`subOrderStatus.buyer.cancelled.intro.${input.by}`, values)
      : t(`subOrderStatus.buyer.${input.toStatus}.intro`, values);
  }
  const values = { buyer: input.buyerName, number: input.subOrderNumber };
  return input.toStatus === "cancelled"
    ? t(`subOrderStatus.supplier.cancelled.intro.${input.by}`, values)
    : t(`subOrderStatus.supplier.${input.toStatus}.intro`, values);
}

export type SubOrderStatusChangedEmailProps = SubOrderStatusChangedInput & {
  t: EmailTranslator;
  shared: SharedTranslator;
};

export function SubOrderStatusChangedEmail(
  props: SubOrderStatusChangedEmailProps,
) {
  const { audience, toStatus, reason, refundCents, url, t, shared } = props;
  const cancelled = toStatus === "cancelled";
  const refunded =
    cancelled &&
    audience === "buyer" &&
    refundCents !== null &&
    refundCents > 0;
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={
        audience === "buyer"
          ? t("subOrderStatus.buyer.preview", { supplier: props.supplierName })
          : t("subOrderStatus.supplier.preview", { buyer: props.buyerName })
      }
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("subOrderStatus.greeting")}
        <br />
        {introOf(props, t)}
      </Text>
      {cancelled && reason ? (
        <Text style={emailText}>
          <strong>{t("subOrderStatus.reason")}</strong>
          <br />
          <span style={{ whiteSpace: "pre-line" }}>
            {reasonText(reason, shared)}
          </span>
        </Text>
      ) : null}
      {refunded ? (
        <Text style={emailText}>
          {t("subOrderStatus.buyer.cancelled.refund", {
            amount: formatMoney(BigInt(refundCents)),
          })}
        </Text>
      ) : null}
      {cancelled ? (
        <Text style={emailText}>
          {audience === "buyer"
            ? t("subOrderStatus.buyer.cancelled.others")
            : t("subOrderStatus.supplier.cancelled.stop")}
        </Text>
      ) : null}
      <EmailAction
        label={t("order.button")}
        url={url}
        linkHelp={t("layout.linkHelp")}
      />
    </EmailLayout>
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

export function renderSubOrderStatusChanged(
  input: SubOrderStatusChangedInput,
): Promise<Rendered> {
  const t = emailTranslator();
  return rendered(
    subjectOf(input, t),
    <SubOrderStatusChangedEmail {...input} t={t} shared={sharedTranslator()} />,
  );
}
