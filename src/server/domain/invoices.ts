/**
 * The pro-forma download (D13-B1 part 2; matrix: invoice.download — every buyer member for its own orders, the
 * platform for all; never a supplier: the pro-forma lists other suppliers' lines and prices, decision 9.5).
 *
 * Called by the download route inside `withTx(actor)` (rules 2 and 4). The query says the actor's scope itself and
 * RLS (`proforma_invoices_read`) is the second line. Another buyer's order, a malformed id and an order without a
 * platform part (no pro-forma, decision 012 §5) are all NotFound (rule 6).
 *
 *   getInvoiceFile         the current pro-forma of the order and its file key (null = not rendered yet)
 *   requestInvoiceRender   enqueues `invoice.render` again (the file is missing): in the caller's transaction (rule 11),
 *                          after the same lookup, so it can only be asked for an invoice the actor may download.
 *                          The job is idempotent; asking twice renders once.
 */
import { and, desc, eq, type SQL } from "drizzle-orm";
import { z } from "zod";
import { proformaInvoices } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import type { Actor } from "./actor";
import { NotFound } from "./errors";
import { assertCan } from "./policy";

const inputSchema = z.strictObject({ orderId: z.uuid() });
export type InvoiceFileInput = z.input<typeof inputSchema>;

export type InvoiceFile = {
  invoiceId: string;
  /** `PF-2026-000045` — for the file name. */
  number: string;
  /** `invoices/<order id>.pdf` once the worker rendered it; `null` until then. */
  fileKey: string | null;
};

/** The pro-formas the actor may download: a buyer its own orders', the platform all. */
function ownInvoices(actor: Actor): SQL | undefined {
  return actor.orgType === "platform"
    ? undefined
    : eq(proformaInvoices.buyerOrgId, actor.orgId);
}

export async function getInvoiceFile(
  tx: Tx,
  actor: Actor,
  rawInput: InvoiceFileInput,
): Promise<InvoiceFile> {
  assertCan(actor, "invoice.download");
  // A malformed id is "no such order" (404), like getOrder.
  const parsed = inputSchema.safeParse(rawInput);
  if (!parsed.success) throw new NotFound();
  // The current pro-forma: the newest version still `issued` (012: there is only ever version 1).
  const [invoice] = await tx
    .select({
      invoiceId: proformaInvoices.id,
      number: proformaInvoices.number,
      fileKey: proformaInvoices.storageKey,
    })
    .from(proformaInvoices)
    .where(
      and(
        eq(proformaInvoices.orderId, parsed.data.orderId),
        eq(proformaInvoices.status, "issued"),
        ownInvoices(actor),
      ),
    )
    .orderBy(desc(proformaInvoices.version))
    .limit(1);
  if (!invoice) throw new NotFound();
  return invoice;
}

export async function requestInvoiceRender(
  tx: Tx,
  actor: Actor,
  rawInput: InvoiceFileInput,
): Promise<void> {
  const { invoiceId } = await getInvoiceFile(tx, actor, rawInput);
  // Each click while the file is missing enqueues one more job (a `singletonKey` does not dedupe on a standard
  // queue). Harmless: the worker takes one at a time, and once the file exists the next job is a no-op.
  await enqueue(tx, "invoice.render", { invoiceId });
}
