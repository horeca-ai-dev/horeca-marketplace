/**
 * What the checkout writes into a pro-forma invoice (D9-B1c, decision 012 §5) — the shape the invoice HTML (D13-A1)
 * and the PDF job (D13-B1) read. Everything the PDF prints is here; it never reads live data. JSON stored in the
 * database uses snake_case keys, like `settings.platform_company` (the issuer snapshot).
 *
 * The pro-forma covers the PLATFORM part of an order only (the sub-orders paid by card through the platform); an
 * order without one gets no pro-forma.
 */
import { z } from "zod";

/**
 * `settings.platform_company` as checkout copies it into `proforma_invoices.issuer_snapshot` (the seed:
 * src/server/db/seed/settings.ts). Checked by the invoice HTML before anything is printed (D13-A1); moved here from
 * src/server/invoices/invoice-html.ts (D13-B1) so checkout can check the setting with the same schema.
 */
export const issuerSnapshotSchema = z.object({
  legal_name: z.string(),
  tax_id: z.string(),
  vat_number: z.string().nullable(),
  address: z.string(),
  iban: z.string(),
  bank_name: z.string(),
});
export type IssuerSnapshot = z.infer<typeof issuerSnapshotSchema>;

/** The buyer as it was at checkout (also `orders.buyer_snapshot` and `sub_orders.buyer_snapshot`). */
export type BuyerSnapshot = {
  legal_name: string;
  tax_id: string;
  vat_number: string | null;
  address_line: string;
  city: string;
  postal_code: string;
  country: string;
};

/** The delivery location as it was at checkout (`orders.delivery_snapshot`, `sub_orders.delivery_snapshot`). */
export type DeliverySnapshot = {
  label: string;
  address_line: string;
  city: string;
  postal_code: string;
  country: string;
  contact_name: string | null;
  contact_phone: string | null;
};

export type ProformaLine = {
  sku: string;
  name: string;
  unit: string;
  quantity: number;
  unit_price_cents: number;
  vat_rate_bps: number;
  net_cents: number;
  vat_cents: number;
  gross_cents: number;
};

/** One platform sub-order: one supplier's lines. */
export type ProformaSection = {
  sub_order_number: string;
  supplier_org_id: string;
  supplier_name: string;
  lines: ProformaLine[];
  net_cents: number;
  vat_cents: number;
  gross_cents: number;
};

/** `proforma_invoices.content_snapshot`. */
export type ProformaContent = {
  order_number: string;
  sections: ProformaSection[];
};

/** One row of `proforma_invoices.vat_breakdown`: per VAT rate, sums of the already-rounded lines. */
export type ProformaVatRow = {
  rate_bps: number;
  net_cents: number;
  vat_cents: number;
};
