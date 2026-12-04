/**
 * The two order e-mails (D8-A2), enqueued by `createOrder` in the checkout transaction (decision 012 §4):
 *   order-confirmation      → the buyer: every sub-order by supplier, with its mode, lines and amounts, and the total;
 *   supplier-new-sub-order  → one supplier: ITS sub-order only — never another supplier's lines or the order total
 *                             (decision 9.5: a supplier never reads `orders`). The input has no field for either.
 *
 * Props are picks of the real rows (`orders`, `sub_orders`, `order_lines`) and snapshots (`DeliverySnapshot`,
 * `BuyerSnapshot`), so the processor (`jobs/email-send.ts`) passes what it read without reshaping it. The supplier
 * gets exactly the buyer data its sub-order carries (`sub_orders.buyer_snapshot`, the same in both modes).
 *
 * No arithmetic here (rule 7): every amount is a stored, already-summed column; the template only formats.
 * Mode wording is the cart's and the badge's own keys (`sharedTranslator`), not a second phrasing.
 */
import { APP_LOCALE } from "@/i18n/config";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import type { PlacedSubOrder, PurchaseMode } from "@/lib/schemas/checkout";
import { PRODUCT_UNITS } from "@/lib/schemas/product";
import type { BuyerSnapshot, DeliverySnapshot } from "@/lib/schemas/proforma";
import type { orderLines, orders, subOrders } from "@/server/db/schema";
import { Link, render, Text } from "@react-email/components";
import type { CSSProperties, ReactElement } from "react";
import {
  emailTranslator,
  sharedTranslator,
  type EmailTranslator,
  type SharedTranslator,
} from "../translator";
import { EmailLayout, emailColors, emailText } from "./base-layout";
import { EmailAction } from "./parts";

type OrderRow = typeof orders.$inferSelect;
type SubOrderRow = typeof subOrders.$inferSelect;
type OrderLineRow = typeof orderLines.$inferSelect;

/** One ordered line, as stored (`order_lines`, by `position`). */
export type OrderEmailLine = Pick<
  OrderLineRow,
  | "sku"
  | "name"
  | "unit"
  | "quantity"
  | "unitPriceCents"
  | "vatRateBps"
  | "lineNetCents"
>;

type SubOrderAmounts = Pick<
  SubOrderRow,
  "number" | "mode" | "netCents" | "vatCents" | "grossCents"
>;

export type OrderConfirmationInput = {
  order: Pick<
    OrderRow,
    "number" | "placedAt" | "netCents" | "vatCents" | "grossCents"
  >;
  /** `orders.delivery_snapshot`. */
  delivery: DeliverySnapshot;
  /** By `sub_orders.number`; the supplier's name as `PlacedSubOrder` has it (`org_profiles.legal_name`). */
  subOrders: (SubOrderAmounts &
    Pick<PlacedSubOrder, "supplierName"> & { lines: OrderEmailLine[] })[];
  /** The buyer's order page. */
  url: string;
  /** The pro-forma PDF (D13-B1) — only when the order has a card part; `null` otherwise. */
  invoiceUrl: string | null;
};

export type SupplierNewSubOrderInput = {
  subOrder: SubOrderAmounts & Pick<SubOrderRow, "createdAt">;
  /** `sub_orders.buyer_snapshot`. */
  buyer: BuyerSnapshot;
  /** `sub_orders.delivery_snapshot`. */
  delivery: DeliverySnapshot;
  lines: OrderEmailLine[];
  /** The supplier's sub-order page. */
  url: string;
};

type Rendered = { subject: string; html: string; text: string };
type Amounts = { netCents: number; vatCents: number; grossCents: number };

const money = (cents: number) => formatMoney(BigInt(cents));

const small: CSSProperties = {
  ...emailText,
  fontSize: "14px",
  lineHeight: "20px",
};
const heading: CSSProperties = {
  ...emailText,
  fontSize: "18px",
  lineHeight: "26px",
  fontWeight: 600,
  margin: "0 0 4px",
};
const amountCell: CSSProperties = {
  ...small,
  margin: 0,
  textAlign: "right",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
  verticalAlign: "top",
  paddingLeft: "16px",
};
const rule = `1px solid ${emailColors.border}`;

/** Order lines stored as text: a known unit gets the catalogue's short label, anything else is shown as stored. */
function unitLabel(unit: string, shared: SharedTranslator): string {
  const known = PRODUCT_UNITS.find((u) => u === unit);
  return known ? shared(`catalogue.units.${known}`) : unit;
}

function Delivery({
  delivery,
  t,
}: {
  delivery: DeliverySnapshot;
  t: EmailTranslator;
}) {
  const contact = [delivery.contact_name, delivery.contact_phone]
    .filter(Boolean)
    .join(", ");
  return (
    <Text style={emailText}>
      <strong>{t("order.delivery")}</strong>
      <br />
      {delivery.label}
      <br />
      {delivery.address_line}
      <br />
      {`${delivery.postal_code} ${delivery.city}`}
      {contact ? (
        <>
          <br />
          {t("order.contact", { contact })}
        </>
      ) : null}
    </Text>
  );
}

function Lines({
  lines,
  t,
  shared,
}: {
  lines: OrderEmailLine[];
  t: EmailTranslator;
  shared: SharedTranslator;
}) {
  return (
    <table
      role="presentation"
      data-text="table"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ borderCollapse: "collapse" }}
    >
      <thead>
        <tr>
          <th
            align="left"
            style={{
              ...small,
              margin: 0,
              fontWeight: 500,
              color: emailColors.muted,
              paddingBottom: "8px",
            }}
          >
            {t("order.item")}
          </th>
          <th
            align="right"
            style={{
              ...amountCell,
              fontWeight: 500,
              color: emailColors.muted,
              paddingBottom: "8px",
            }}
          >
            {t("order.net")}
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line, index) => (
          <tr key={index}>
            <td
              style={{
                ...small,
                margin: 0,
                borderTop: rule,
                padding: "8px 0",
                verticalAlign: "top",
              }}
            >
              {line.name}
              <br />
              <span style={{ color: emailColors.muted }}>
                {t("order.lineMeta", {
                  sku: line.sku,
                  quantity: line.quantity,
                  unit: unitLabel(line.unit, shared),
                  price: money(line.unitPriceCents),
                  rate: formatNumber(line.vatRateBps / 100),
                })}
              </span>
            </td>
            <td
              style={{
                ...amountCell,
                borderTop: rule,
                padding: "8px 0 8px 16px",
              }}
            >
              {money(line.lineNetCents)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Net / VAT / gross of a sub-order or the order, gross in semibold (DESIGN.md: totals are 600). */
function AmountRows({ amounts, t }: { amounts: Amounts; t: EmailTranslator }) {
  const rows = [
    [t("order.net"), amounts.netCents, false],
    [t("order.vat"), amounts.vatCents, false],
    [t("order.gross"), amounts.grossCents, true],
  ] as const;
  return (
    <table
      role="presentation"
      data-text="table"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{
        borderCollapse: "collapse",
        borderTop: rule,
        margin: "0 0 16px",
      }}
    >
      <tbody>
        {rows.map(([label, cents, strong]) => (
          <tr key={label}>
            <td
              style={{
                ...small,
                margin: 0,
                paddingTop: "8px",
                fontWeight: strong ? 600 : 400,
              }}
            >
              {label}
            </td>
            <td
              style={{
                ...amountCell,
                paddingTop: "8px",
                fontWeight: strong ? 600 : 400,
              }}
            >
              {money(cents)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The buyer's mode, in the cart's own words (`cart.mode.*`): the option they chose. */
function BuyerMode({
  mode,
  t,
  shared,
}: {
  mode: PurchaseMode;
  t: EmailTranslator;
  shared: SharedTranslator;
}) {
  return (
    <Text style={small}>
      {t("order.mode", { mode: shared(`status.purchaseMode.${mode}`) })}
      <br />
      <strong>
        {mode === "direct"
          ? shared("cart.mode.direct.title")
          : shared("cart.mode.platform.title")}
      </strong>
      {mode === "direct" ? (
        <>
          <br />
          {shared("cart.mode.direct.consequence")}
        </>
      ) : null}
    </Text>
  );
}

// ───────────────────────── buyer: order confirmation ─────────────────────────

export function OrderConfirmationEmail({
  order,
  delivery,
  subOrders,
  url,
  invoiceUrl,
  t,
  shared,
}: OrderConfirmationInput & { t: EmailTranslator; shared: SharedTranslator }) {
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={t("order.confirmation.preview", {
        suppliers: subOrders.length,
        total: money(order.grossCents),
      })}
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("order.greeting")}
        <br />
        {t("order.confirmation.intro", { number: order.number })}
      </Text>
      <Text style={emailText}>
        {t("order.placedOn", { date: formatDate(order.placedAt) })}
      </Text>
      <Delivery delivery={delivery} t={t} />
      {subOrders.map((sub) => (
        <div key={sub.number} style={{ margin: "24px 0 0" }}>
          <Text style={heading}>{sub.supplierName}</Text>
          <Text style={{ ...small, color: emailColors.muted }}>
            {t("order.subOrderNumber", { number: sub.number })}
          </Text>
          <BuyerMode mode={sub.mode} t={t} shared={shared} />
          <Lines lines={sub.lines} t={t} shared={shared} />
          <AmountRows amounts={sub} t={t} />
        </div>
      ))}
      <Text style={{ ...heading, margin: "24px 0 4px" }}>
        {t("order.confirmation.total")}
      </Text>
      <AmountRows amounts={order} t={t} />
      {invoiceUrl ? (
        <Text style={emailText}>
          <Link href={invoiceUrl} style={{ color: emailColors.primary }}>
            {t("order.proforma")}
          </Link>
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

// ───────────────────────── supplier: new sub-order ─────────────────────────

export function SupplierNewSubOrderEmail({
  subOrder,
  buyer,
  delivery,
  lines,
  url,
  t,
  shared,
}: SupplierNewSubOrderInput & {
  t: EmailTranslator;
  shared: SharedTranslator;
}) {
  return (
    <EmailLayout
      lang={APP_LOCALE}
      preview={t("order.supplier.preview", {
        buyer: buyer.legal_name,
        total: money(subOrder.grossCents),
      })}
      brand={t("layout.brand")}
      footer={t("layout.footer")}
    >
      <Text style={emailText}>
        {t("order.greeting")}
        <br />
        {t("order.supplier.intro", {
          buyer: buyer.legal_name,
          number: subOrder.number,
        })}
      </Text>
      <Text style={emailText}>
        {t("order.placedOn", { date: formatDate(subOrder.createdAt) })}
      </Text>
      <Text style={emailText}>
        <strong>{t("order.supplier.buyer")}</strong>
        <br />
        {buyer.legal_name}
        <br />
        {t("order.supplier.taxId", { taxId: buyer.tax_id })}
        {buyer.vat_number ? (
          <>
            <br />
            {t("order.supplier.vatNumber", { vatNumber: buyer.vat_number })}
          </>
        ) : null}
        <br />
        {`${buyer.address_line}, ${buyer.postal_code} ${buyer.city}`}
      </Text>
      <Delivery delivery={delivery} t={t} />
      <Text style={small}>
        {t("order.mode", {
          mode: shared(`status.purchaseMode.${subOrder.mode}`),
        })}
        <br />
        {subOrder.mode === "direct"
          ? t("order.supplier.direct")
          : t("order.supplier.platform")}
      </Text>
      <Lines lines={lines} t={t} shared={shared} />
      <Text style={{ ...heading, margin: "16px 0 4px" }}>
        {t("order.supplier.total")}
      </Text>
      <AmountRows amounts={subOrder} t={t} />
      <EmailAction
        label={t("order.button")}
        url={url}
        linkHelp={t("layout.linkHelp")}
      />
    </EmailLayout>
  );
}

// ───────────────────────── render ─────────────────────────

/**
 * In the plain text, html-to-text writes table cells one after another ("Neto49,95 €"). Our line and amount tables
 * (marked `data-text="table"`; the layout's own tables are not) are laid out as text columns instead.
 */
const PLAIN_TEXT_TABLES = {
  selector: "table[data-text=table]",
  format: "dataTable",
  options: { uppercaseHeaderCells: false, maxColumnWidth: 50 },
};

async function rendered(
  subject: string,
  element: ReactElement,
): Promise<Rendered> {
  return {
    subject,
    html: await render(element),
    text: await render(element, {
      plainText: true,
      htmlToTextOptions: { selectors: [PLAIN_TEXT_TABLES] },
    }),
  };
}

export function renderOrderConfirmation(
  input: OrderConfirmationInput,
): Promise<Rendered> {
  const t = emailTranslator();
  return rendered(
    t("order.confirmation.subject", { number: input.order.number }),
    <OrderConfirmationEmail {...input} t={t} shared={sharedTranslator()} />,
  );
}

export function renderSupplierNewSubOrder(
  input: SupplierNewSubOrderInput,
): Promise<Rendered> {
  const t = emailTranslator();
  return rendered(
    t("order.supplier.subject", {
      number: input.subOrder.number,
      buyer: input.buyer.legal_name,
    }),
    <SupplierNewSubOrderEmail {...input} t={t} shared={sharedTranslator()} />,
  );
}
