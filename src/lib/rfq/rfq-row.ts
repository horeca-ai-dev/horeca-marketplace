/**
 * RFQ summary → what a table row of the two RFQ lists carries to the browser (S5-A1), and the rows of the buyer's
 * quote comparison (S5-A2). Pure, no React. Dates are formatted here, on the server side of the page, so the
 * browser never formats in its own time zone; amounts stay integer cents (MoneyText formats, nothing calculates).
 */
import { formatDate } from "@/lib/format";
import { formatIsoDate } from "@/lib/pricing/display";
import type { PurchaseMode } from "@/lib/schemas/checkout";
import type {
  RfqDetail,
  RfqQuoteState,
  RfqStatus,
  RfqSummary,
  RfqUnit,
} from "@/lib/schemas/rfq";

export type RfqRow = {
  id: string;
  number: string;
  title: string;
  buyerName: string;
  quantity: number;
  unit: RfqUnit;
  /** DD.MM.YYYY — the last day for quotes. */
  dueDate: string;
  status: RfqStatus;
  /** `open` but the last day has passed: no supplier can quote any more. */
  duePassed: boolean;
  /** Buyer: quotes received. Supplier: 1 when it has quoted, else 0. */
  quoteCount: number;
};

export function toRfqRow(summary: RfqSummary): RfqRow {
  return {
    id: summary.id,
    number: summary.number,
    title: summary.title,
    buyerName: summary.buyerName,
    quantity: summary.quantity,
    unit: summary.unit,
    dueDate: formatIsoDate(summary.quotesDueOn),
    status: summary.status,
    duePassed: summary.status === "open" && !summary.acceptingQuotes,
    quoteCount: summary.quoteCount,
  };
}

/** A timestamp of the contract (`createdAt`, `submittedAt`) → DD.MM.YYYY in the app's time zone. */
export function formatRfqDay(iso: string): string {
  return formatDate(new Date(iso));
}

/** The quote of one invited supplier, as the comparison shows it. */
export type QuoteCells = {
  id: string;
  unitPriceCents: number;
  vatRateBps: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
  leadTimeDays: number;
  /** DD.MM.YYYY. */
  validUntil: string;
  note: string | null;
  state: RfqQuoteState;
  /** The modes the buyer may accept it in; empty = no accept button. */
  acceptModes: PurchaseMode[];
};

/** One row per INVITED supplier: its quote, or `null` while it has not sent one. */
export type ComparisonRow = {
  supplierOrgId: string;
  supplierName: string;
  quote: QuoteCells | null;
};

/**
 * The comparison's rows: every invited supplier once, in the detail's own order (by name), with its quote when it
 * has one. A quote whose supplier is not among the invited ones cannot exist (the domain inserts only invited
 * suppliers' quotes); if it ever did, it is still shown, after the others — never dropped.
 */
export function toComparisonRows(
  detail: Pick<RfqDetail, "invitedSuppliers" | "quotes">,
): ComparisonRow[] {
  const cellsOf = (quote: RfqDetail["quotes"][number]): QuoteCells => ({
    id: quote.id,
    unitPriceCents: quote.unitPriceCents,
    vatRateBps: quote.vatRateBps,
    netCents: quote.netCents,
    vatCents: quote.vatCents,
    grossCents: quote.grossCents,
    leadTimeDays: quote.leadTimeDays,
    validUntil: formatIsoDate(quote.validUntil),
    note: quote.note,
    state: quote.state,
    acceptModes: quote.acceptModes,
  });
  const bySupplier = new Map(detail.quotes.map((q) => [q.supplierOrgId, q]));
  const invited = new Set(detail.invitedSuppliers.map((s) => s.orgId));
  return [
    ...detail.invitedSuppliers.map((supplier) => {
      const quote = bySupplier.get(supplier.orgId);
      return {
        supplierOrgId: supplier.orgId,
        supplierName: supplier.name,
        quote: quote ? cellsOf(quote) : null,
      };
    }),
    ...detail.quotes
      .filter((quote) => !invited.has(quote.supplierOrgId))
      .map((quote) => ({
        supplierOrgId: quote.supplierOrgId,
        supplierName: quote.supplierName,
        quote: cellsOf(quote),
      })),
  ];
}
