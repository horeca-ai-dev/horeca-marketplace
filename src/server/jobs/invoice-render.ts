/**
 * The `invoice.render` processor — the pro-forma of an order's platform part as a PDF in storage (D13-B1, decision
 * 012 §5). Enqueued by the checkout in the same transaction as the invoice (D9-B1c), and again by the download route
 * when the file is missing (D13-B1 part 2). The payload is untrusted (rule 11): it only names the invoice; everything
 * printed is read here, from the `proforma_invoices` row (snapshots only, rule 8).
 *
 *   1. the row (worker login) — no such invoice → logged, nothing to do;
 *   2. already done — `storage_key` set AND the object exists → nothing (a repeated job is a no-op). A key without
 *      its object (a lost file) is rendered again;
 *   3. the HTML (renderInvoiceHtml, D13-A1) — a snapshot that fails its schema is logged as an error and the job ends
 *      WITHOUT a retry: the stored snapshot never changes, so trying again cannot help (decided 04.12.2026);
 *   4. the PDF (Chromium, src/server/invoices/pdf.ts) and the upload to `invoices/<order id>.pdf` — outside any
 *      transaction (rule 11). A failure here throws → pg-boss retries;
 *   5. `storage_key` + `pdf_generated_at` (worker column grant), which is what makes `pdfReady` true on the order.
 *
 * The same invoice rendered twice at once writes the same file twice — harmless. The object key comes from the
 * ORDER id (storage/keys.ts): one pro-forma per order.
 */
import { eq, sql } from "drizzle-orm";
import { ZodError } from "zod";
import { proformaInvoices } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { loadInvoiceFonts } from "@/server/invoices/fonts";
import { renderInvoiceHtml } from "@/server/invoices/invoice-html";
import { renderPdf, type RenderPdf } from "@/server/invoices/pdf";
import { getLogger } from "@/server/logger";
import { storage as defaultStorage, type Storage } from "@/server/storage";
import { invoiceKey } from "@/server/storage/keys";
import type { Payload } from "./queues";

const log = getLogger("invoice-render");

/** What the processor did — logged, and asserted by the tests. */
export type InvoiceRenderOutcome =
  "unknown_invoice" | "already_rendered" | "broken_snapshot" | "rendered";

export type InvoiceRenderDeps = {
  render?: RenderPdf;
  storage?: Pick<Storage, "head" | "put">;
};

export async function processInvoiceRender(
  data: Payload<"invoice.render">,
  { render = renderPdf, storage = defaultStorage }: InvoiceRenderDeps = {},
): Promise<InvoiceRenderOutcome> {
  const { invoiceId } = data;
  // Only what the template prints (its `ProformaInvoiceInput`) and what this job needs.
  const invoice = await withSystemTx(async (tx) => {
    const [row] = await tx
      .select({
        orderId: proformaInvoices.orderId,
        storageKey: proformaInvoices.storageKey,
        number: proformaInvoices.number,
        issuedAt: proformaInvoices.issuedAt,
        dueDate: proformaInvoices.dueDate,
        paymentReference: proformaInvoices.paymentReference,
        issuerSnapshot: proformaInvoices.issuerSnapshot,
        buyerSnapshot: proformaInvoices.buyerSnapshot,
        contentSnapshot: proformaInvoices.contentSnapshot,
        vatBreakdown: proformaInvoices.vatBreakdown,
        netCents: proformaInvoices.netCents,
        vatCents: proformaInvoices.vatCents,
        grossCents: proformaInvoices.grossCents,
      })
      .from(proformaInvoices)
      .where(eq(proformaInvoices.id, invoiceId));
    return row;
  });
  if (!invoice) {
    log.info({ invoiceId }, "no such invoice; nothing rendered");
    return "unknown_invoice";
  }

  const key = invoiceKey(invoice.orderId);
  if (invoice.storageKey !== null && (await storage.head(key)) !== null) {
    log.info({ invoiceId }, "invoice already rendered; nothing to do");
    return "already_rendered";
  }

  let html: string;
  try {
    html = renderInvoiceHtml(invoice, await loadInvoiceFonts());
  } catch (err) {
    if (!(err instanceof ZodError)) throw err;
    // Which field, never its value (the snapshots hold company data).
    log.error(
      {
        invoiceId,
        issues: err.issues.map((issue) => ({
          path: issue.path.join("."),
          code: issue.code,
        })),
      },
      "invoice snapshot does not match its schema; not rendered, not retried",
    );
    return "broken_snapshot";
  }

  const pdf = await render(html);
  await storage.put(key, pdf, { contentType: "application/pdf" });
  await withSystemTx((tx) =>
    tx
      .update(proformaInvoices)
      .set({ storageKey: key, pdfGeneratedAt: sql`now()` })
      .where(eq(proformaInvoices.id, invoiceId)),
  );
  log.info({ invoiceId, bytes: pdf.byteLength }, "invoice rendered");
  return "rendered";
}
