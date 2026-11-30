/**
 * Submits one sub-order to its supplier's order API (decision 012 §7) — in the MVP the mock in `mock-services`.
 *
 *   POST {SUPPLIER_API_URL}/suppliers/{code}/orders   (Bearer SUPPLIER_API_KEY)
 *        { subOrderId, lines: [{ sku, qty }] }
 *   → 200 { subOrderId, status: "accepted" | "rejected", lines }
 *
 * 200 means the supplier ANSWERED — accepted or rejected (a rejection is a business answer, not a failure). The API is
 * idempotent by sub-order id: sending the same sub-order again gets the same answer, and stock is taken once. Anything
 * else (non-2xx, a timeout, a body of the wrong shape) is a `SupplierApiError`: no answer, try again later.
 */
import { z } from "zod";
import { env } from "@/env.core";
import { SupplierApiError, supplierApiUrl } from "./stock-api";

const answerSchema = z.object({
  subOrderId: z.string(),
  status: z.enum(["accepted", "rejected"]),
  lines: z.array(
    z.object({
      sku: z.string(),
      qty: z.number(),
      status: z.enum(["ok", "rejected"]),
      reason: z.string().optional(),
    }),
  ),
});

export type SupplierOrderAnswer = z.infer<typeof answerSchema>;

export async function submitSupplierOrder(
  supplierCode: string,
  order: { subOrderId: string; lines: { sku: string; qty: number }[] },
  options: { timeoutMs: number },
): Promise<SupplierOrderAnswer> {
  let response: Response;
  try {
    response = await fetch(supplierApiUrl(supplierCode, "orders"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SUPPLIER_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(order),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    throw new SupplierApiError(
      `the order API did not answer (${(error as Error).name})`,
    );
  }
  if (!response.ok) {
    throw new SupplierApiError(`the order API answered ${response.status}`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new SupplierApiError("the order answer is not JSON");
  }
  const parsed = answerSchema.safeParse(body);
  if (!parsed.success || parsed.data.subOrderId !== order.subOrderId) {
    throw new SupplierApiError("the order answer has an unexpected shape");
  }
  return parsed.data;
}
