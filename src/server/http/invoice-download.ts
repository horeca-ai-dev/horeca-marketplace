/**
 * The pro-forma download (D13-B1 part 2): GET /api/orders/{orderId}/invoice. The route file only resolves the session
 * and calls this, so the flow can be tested without Next.js.
 *
 *   1. the invoice, in the actor's scope (src/server/domain/invoices.ts) — a supplier, another buyer's order, a
 *      malformed id or an order without a platform part → 404;
 *   2. the file from storage, OUTSIDE the transaction (rule 11);
 *   3. no file yet (not rendered, or lost) → `invoice.render` is enqueued again and the answer is 503 with
 *      `Retry-After` — the worker renders it in a few seconds.
 *
 * Headers: `inline` (the browser shows the PDF; saving keeps the name `Predracun-PF-2026-000045.pdf`), `private,
 * no-store` (one buyer's prices), `nosniff`.
 */
import { Readable } from "node:stream";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { getInvoiceFile, requestInvoiceRender } from "@/server/domain/invoices";
import { storage } from "@/server/storage";
import { contentDisposition } from "./csv-download";
import { problem } from "./problem";

/** Seconds the client is told to wait while the worker renders the PDF. */
export const RENDER_RETRY_AFTER_S = 30;

export async function handleInvoiceDownload(
  actor: Actor,
  orderId: string,
): Promise<Response> {
  const invoice = await withTx(actor, (tx) =>
    getInvoiceFile(tx, actor, { orderId }),
  );
  const object = invoice.fileKey ? await storage.get(invoice.fileKey) : null;
  if (!object) {
    await withTx(actor, (tx) => requestInvoiceRender(tx, actor, { orderId }));
    const response = problem(
      503,
      "INVOICE_NOT_READY",
      "The pro-forma is being prepared. Please try again in a minute.",
    );
    response.headers.set("Retry-After", String(RENDER_RETRY_AFTER_S));
    return response;
  }
  return new Response(Readable.toWeb(object.body) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(object.size),
      "Content-Disposition": contentDisposition(
        `Predracun-${invoice.number}.pdf`,
        "inline",
      ),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
