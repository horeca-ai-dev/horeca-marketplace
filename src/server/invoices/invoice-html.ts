/**
 * The pro-forma invoice as ONE self-contained HTML document (D13-A1) — what the worker's Chromium prints to PDF
 * (D13-B1: `page.setContent(html)` → `page.pdf()`).
 *
 * Pure: no Next.js, no database, no network, no file access. Everything printed comes from the `proforma_invoices`
 * row (rule 8: snapshots only) and the message catalogue; the fonts come in as base64 strings and are embedded as
 * `data:` URLs, so the page renders with the network blocked.
 *
 * - Every value from the row is escaped by the `html` tag (./html.ts) — names and addresses are typed by users.
 * - Nothing is calculated: amounts are the stored cents, formatted by src/lib/format.ts (rule 7).
 * - Paging is CSS only: A4 `@page`, each line table's <thead> repeats on every page, rows never split, and the
 *   page footer ("Strana 1 od 3") is a CSS page-margin box — checked on Chromium 158 (Playwright 1.65.0), so the
 *   PDF job must NOT use Playwright's own header / footer.
 */
import { z } from "zod";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { PRODUCT_UNITS } from "@/lib/schemas/product";
import type {
  BuyerSnapshot,
  ProformaContent,
  ProformaSection,
  ProformaVatRow,
} from "@/lib/schemas/proforma";
import type { proformaInvoices } from "@/server/db/schema/orders";
import { cssString, html, raw, type SafeHtml } from "./html";
import { invoiceTranslator, sharedTranslator } from "./translator";

type InvoiceRow = typeof proformaInvoices.$inferSelect;

/**
 * What the template reads: these columns of the `proforma_invoices` row, exactly as Drizzle selects them (a renamed
 * or retyped column fails the type check here). The four jsonb columns are `unknown` for Drizzle; they are checked
 * below before anything is printed.
 */
export type ProformaInvoiceInput = Pick<
  InvoiceRow,
  | "number"
  | "issuedAt"
  | "dueDate"
  | "paymentReference"
  | "issuerSnapshot"
  | "buyerSnapshot"
  | "contentSnapshot"
  | "vatBreakdown"
  | "netCents"
  | "vatCents"
  | "grossCents"
>;

/** The two subset files of Schibsted Grotesk (src/app/fonts/) as base64 woff2 — see ./fonts.ts. */
export type InvoiceFonts = { latin: string; latinExt: string };

/** `settings.platform_company` as checkout copied it into `issuer_snapshot` (src/server/db/seed/settings.ts). */
export type IssuerSnapshot = z.infer<typeof issuerSchema>;

const issuerSchema = z.object({
  legal_name: z.string(),
  tax_id: z.string(),
  vat_number: z.string().nullable(),
  address: z.string(),
  iban: z.string(),
  bank_name: z.string(),
});

const buyerSchema = z.object({
  legal_name: z.string(),
  tax_id: z.string(),
  vat_number: z.string().nullable(),
  address_line: z.string(),
  city: z.string(),
  postal_code: z.string(),
  country: z.string(),
}) satisfies z.ZodType<BuyerSnapshot>;

const amounts = {
  net_cents: z.number().int(),
  vat_cents: z.number().int(),
  gross_cents: z.number().int(),
};

const contentSchema = z.object({
  order_number: z.string(),
  sections: z.array(
    z.object({
      sub_order_number: z.string(),
      supplier_org_id: z.string(),
      supplier_name: z.string(),
      lines: z.array(
        z.object({
          sku: z.string(),
          name: z.string(),
          unit: z.string(),
          quantity: z.number(),
          unit_price_cents: z.number().int(),
          vat_rate_bps: z.number().int(),
          ...amounts,
        }),
      ),
      ...amounts,
    }),
  ),
}) satisfies z.ZodType<ProformaContent>;

const vatBreakdownSchema = z.array(
  z.object({
    rate_bps: z.number().int(),
    net_cents: z.number().int(),
    vat_cents: z.number().int(),
  }),
) satisfies z.ZodType<ProformaVatRow[]>;

// The same ranges as src/app/fonts.ts (source: @fontsource-variable/schibsted-grotesk 5.3.0).
const LATIN_RANGE =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT_RANGE =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

const FONT_FAMILY = "Schibsted Grotesk";

// DESIGN.md → Colour tokens. Paper: black text on white, no fills (nothing that wastes ink).
const COLOR = {
  foreground: "#16201B",
  muted: "#55625B",
  border: "#D3DBD6",
  primary: "#1F6B4A",
} as const;

type T = ReturnType<typeof invoiceTranslator>;

const money = (cents: number) => formatMoney(BigInt(cents));

/** 2100 → "21 %", 750 → "7,5 %". */
const percent = (t: T, bps: number) =>
  t("percent", { rate: formatNumber(bps / 100) });

/** A `date` column ("2026-12-12") → "12.12.2026". Noon UTC is the same calendar day in Podgorica. */
const dateOnly = (value: string) => formatDate(new Date(`${value}T12:00:00Z`));

/** A known unit gets the catalogue's short label ("kom"), anything else is printed as stored. */
/**
 * A stored country code ("ME") → its Montenegrin name from the catalogue (`invoice.countries`); a code that is not
 * listed there is printed as stored. Not Intl.DisplayNames: for sr-Latn-ME it gives "Crna Gora" but also the
 * ekavian "Severna Makedonija", so the names are ours.
 */
function countryName(t: T, country: string): string {
  if (!/^[A-Z]{2}$/.test(country)) return country;
  const key = `countries.${country}` as Parameters<T>[0];
  return t.has(key) ? t(key) : country;
}

function unitLabel(unit: string): string {
  const known = PRODUCT_UNITS.find((u) => u === unit);
  return known ? sharedTranslator()(`catalogue.units.${known}`) : unit;
}

function fontFace(base64: string, unicodeRange: string): string {
  return `@font-face {
  font-family: "${FONT_FAMILY}";
  font-style: normal;
  font-weight: 400 900;
  src: url("data:font/woff2;base64,${base64}") format("woff2");
  unicode-range: ${unicodeRange};
}`;
}

/** The footer's "Strana {page} od {pages}" as a CSS `content` value with the two page counters in it. */
function pageCounterContent(t: T): string {
  const PAGE = "";
  const PAGES = "";
  return t("footer.page", { page: PAGE, pages: PAGES })
    .split(/(|)/)
    .filter((part) => part !== "")
    .map((part) =>
      part === PAGE
        ? "counter(page)"
        : part === PAGES
          ? "counter(pages)"
          : cssString(part),
    )
    .join(" ");
}

function stylesheet(fonts: InvoiceFonts, footerLeft: string, t: T): string {
  const marginBox = `font-family: "${FONT_FAMILY}"; font-size: 8pt; color: ${COLOR.muted};`;
  return `${fontFace(fonts.latin, LATIN_RANGE)}
${fontFace(fonts.latinExt, LATIN_EXT_RANGE)}
@page {
  size: A4;
  margin: 16mm 12mm 20mm;
  @bottom-left { content: ${cssString(footerLeft)}; ${marginBox} }
  @bottom-right { content: ${pageCounterContent(t)}; ${marginBox} }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: "${FONT_FAMILY}", system-ui, "Segoe UI", Arial, sans-serif;
  font-size: 9.5pt;
  line-height: 1.4;
  color: ${COLOR.foreground};
  background: #FFFFFF;
}
h1 { font-size: 22pt; line-height: 1.1; font-weight: 600; margin: 0; }
h2 { font-size: 11pt; font-weight: 600; margin: 0; }
p { margin: 0; }
.muted { color: ${COLOR.muted}; font-size: 8.5pt; }
.strong { font-weight: 600; }
.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.frame { border: 1px solid ${COLOR.border}; border-radius: 6px; box-decoration-break: clone; }

.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24pt; }
.notice { margin-top: 6pt; font-weight: 600; }
.meta { border-collapse: collapse; }
.meta th { text-align: left; font-weight: 400; color: ${COLOR.muted}; padding: 1pt 12pt 1pt 0; }
.meta td { text-align: right; font-variant-numeric: tabular-nums; padding: 1pt 0; }
.meta .number td { font-weight: 600; }

.parties { display: flex; gap: 12pt; margin-top: 16pt; }
.party { flex: 1; padding: 9pt 11pt; overflow-wrap: anywhere; }
.party .name { font-weight: 600; font-size: 10.5pt; margin: 1pt 0 2pt; }

.section { margin-top: 18pt; }
.section-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12pt; margin-bottom: 6pt; break-after: avoid; }
.lines { width: 100%; border-collapse: collapse; table-layout: fixed; }
.lines .c-position { width: 4%; }
.lines .c-quantity { width: 9%; }
.lines .c-rate { width: 5.5%; }
.lines .c-money { width: 12.75%; }
.lines thead { display: table-header-group; }
.lines tr { break-inside: avoid; }
.lines th {
  text-align: left; vertical-align: bottom; font-weight: 600; font-size: 8pt; line-height: 1.25;
  padding: 6pt 4pt; border-bottom: 1px solid ${COLOR.foreground};
}
.lines th.num { text-align: right; white-space: normal; text-wrap: balance; }
.lines td { font-size: 9pt; padding: 4.5pt 4pt; vertical-align: top; border-bottom: 1px solid ${COLOR.border}; }
.lines td.num { font-size: 8pt; line-height: 1.6; }
.lines .num { padding-left: 3pt; padding-right: 3pt; }
.lines .product { overflow-wrap: anywhere; }
.lines .subtotal td { font-weight: 600; border-bottom: 0; border-top: 1px solid ${COLOR.foreground}; }

.summary { display: flex; justify-content: flex-end; margin-top: 18pt; break-inside: avoid; }
.summary-box { width: 56%; }
.summary h2 { margin-bottom: 6pt; }
.summary table { width: 100%; border-collapse: collapse; }
.summary th { text-align: left; font-weight: 600; font-size: 8pt; padding: 6pt 8pt; border-bottom: 1px solid ${COLOR.foreground}; }
.summary th.num { text-align: right; }
.summary td { padding: 5pt 8pt; border-bottom: 1px solid ${COLOR.border}; }
.summary .frame tbody tr:last-child td { border-bottom: 0; }
.totals { margin-top: 10pt; }
.totals td { border-bottom: 0; padding: 3pt 8pt; }
.totals .grand td { font-size: 12.5pt; font-weight: 600; padding-top: 7pt; border-top: 2px solid ${COLOR.primary}; }`;
}

function sectionHtml(section: ProformaSection, t: T): SafeHtml {
  const rows = section.lines.map(
    (line, index) => html`
      <tr>
        <td class="num">${index + 1}</td>
        <td class="product">
          ${line.name}<br /><span class="muted">${line.sku}</span>
        </td>
        <td class="num">
          ${formatNumber(line.quantity)} ${unitLabel(line.unit)}
        </td>
        <td class="num">${money(line.unit_price_cents)}</td>
        <td class="num">${percent(t, line.vat_rate_bps)}</td>
        <td class="num">${money(line.net_cents)}</td>
        <td class="num">${money(line.vat_cents)}</td>
        <td class="num">${money(line.gross_cents)}</td>
      </tr>
    `,
  );
  return html`
    <section class="section">
      <div class="section-head">
        <h2>${t("section.supplier", { name: section.supplier_name })}</h2>
        <p class="muted">
          ${t("section.subOrderNumber", { number: section.sub_order_number })}
        </p>
      </div>
      <div class="frame">
        <table class="lines">
          <colgroup>
            <col class="c-position" />
            <col />
            <col class="c-quantity" />
            <col class="c-money" />
            <col class="c-rate" />
            <col class="c-money" />
            <col class="c-money" />
            <col class="c-money" />
          </colgroup>
          <thead>
            <tr>
              <th class="num">${t("columns.position")}</th>
              <th>${t("columns.product")}</th>
              <th class="num">${t("columns.quantity")}</th>
              <th class="num">${t("columns.unitPrice")}</th>
              <th class="num">${t("columns.vatRate")}</th>
              <th class="num">${t("columns.net")}</th>
              <th class="num">${t("columns.vat")}</th>
              <th class="num">${t("columns.gross")}</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr class="subtotal">
              <td colspan="5">${t("section.subtotal")}</td>
              <td class="num">${money(section.net_cents)}</td>
              <td class="num">${money(section.vat_cents)}</td>
              <td class="num">${money(section.gross_cents)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

/**
 * The invoice as a complete HTML document. Throws (ZodError) when a jsonb column does not have the shape checkout
 * writes — a broken snapshot must fail the job, not print "undefined" on an invoice.
 */
export function renderInvoiceHtml(
  invoice: ProformaInvoiceInput,
  fonts: InvoiceFonts,
): string {
  const t = invoiceTranslator();
  const issuer = issuerSchema.parse(invoice.issuerSnapshot);
  const buyer = buyerSchema.parse(invoice.buyerSnapshot);
  const content = contentSchema.parse(invoice.contentSnapshot);
  const vatRows = vatBreakdownSchema.parse(invoice.vatBreakdown);

  const title = t("documentTitle", { number: invoice.number });
  const buyerPlace = `${buyer.postal_code} ${buyer.city}, ${countryName(t, buyer.country)}`;
  const vatNumber = (value: string | null) =>
    value ? html`<p>${t("party.vatNumber", { vatNumber: value })}</p>` : "";

  return html`<!doctype html>
    <html lang="sr-Latn-ME">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          ${raw(stylesheet(fonts, title, t))}
        </style>
      </head>
      <body>
        <header class="head">
          <div>
            <h1>${t("title")}</h1>
            <p class="notice">${t("notice")}</p>
          </div>
          <table class="meta">
            <tr class="number">
              <th>${t("meta.number")}</th>
              <td>${invoice.number}</td>
            </tr>
            <tr>
              <th>${t("meta.issuedAt")}</th>
              <td>${formatDate(invoice.issuedAt)}</td>
            </tr>
            <tr>
              <th>${t("meta.dueDate")}</th>
              <td>${dateOnly(invoice.dueDate)}</td>
            </tr>
            <tr>
              <th>${t("meta.orderNumber")}</th>
              <td>${content.order_number}</td>
            </tr>
            <tr>
              <th>${t("meta.paymentReference")}</th>
              <td>${invoice.paymentReference}</td>
            </tr>
          </table>
        </header>

        <div class="parties">
          <div class="party frame">
            <p class="muted">${t("party.issuer")}</p>
            <p class="name">${issuer.legal_name}</p>
            <p>${issuer.address}</p>
            <p>${t("party.taxId", { taxId: issuer.tax_id })}</p>
            ${vatNumber(issuer.vat_number)}
            <p>${t("party.iban", { iban: issuer.iban })}</p>
            <p>${t("party.bank", { bankName: issuer.bank_name })}</p>
          </div>
          <div class="party frame">
            <p class="muted">${t("party.buyer")}</p>
            <p class="name">${buyer.legal_name}</p>
            <p>${buyer.address_line}</p>
            <p>${buyerPlace}</p>
            <p>${t("party.taxId", { taxId: buyer.tax_id })}</p>
            ${vatNumber(buyer.vat_number)}
          </div>
        </div>

        ${content.sections.map((section) => sectionHtml(section, t))}

        <div class="summary">
          <div class="summary-box">
            <h2>${t("vatSummary.heading")}</h2>
            <div class="frame">
              <table>
                <thead>
                  <tr>
                    <th>${t("vatSummary.rate")}</th>
                    <th class="num">${t("vatSummary.base")}</th>
                    <th class="num">${t("vatSummary.vat")}</th>
                  </tr>
                </thead>
                <tbody>
                  ${vatRows.map(
                    (row) => html`
                      <tr>
                        <td>${percent(t, row.rate_bps)}</td>
                        <td class="num">${money(row.net_cents)}</td>
                        <td class="num">${money(row.vat_cents)}</td>
                      </tr>
                    `,
                  )}
                </tbody>
              </table>
            </div>
            <table class="totals">
              <tr>
                <td>${t("totals.net")}</td>
                <td class="num">${money(invoice.netCents)}</td>
              </tr>
              <tr>
                <td>${t("totals.vat")}</td>
                <td class="num">${money(invoice.vatCents)}</td>
              </tr>
              <tr class="grand">
                <td>${t("totals.gross")}</td>
                <td class="num">${money(invoice.grossCents)}</td>
              </tr>
            </table>
          </div>
        </div>
      </body>
    </html>`.value;
}
