/**
 * The `invoice.render` processor — renders a pro-forma invoice to PDF (D13-B1). The checkout (D9-B1c) already
 * enqueues the job in the same transaction as the invoice, so every invoice issued from now on has its job; until
 * D13-B1 builds the rendering, the processor only logs and ends the job successfully.
 */
import { getLogger } from "@/server/logger";
import type { Payload } from "./queues";

const log = getLogger("invoice-render");

export async function processInvoiceRender(
  data: Payload<"invoice.render">,
): Promise<void> {
  log.info(
    { invoiceId: data.invoiceId },
    "invoice rendering is not built yet (D13-B1); nothing rendered",
  );
}
