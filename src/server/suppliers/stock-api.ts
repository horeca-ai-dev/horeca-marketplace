/**
 * Client of a supplier's stock API (decision 012 §7) — in the MVP the mock in `mock-services`.
 *
 *   GET {SUPPLIER_API_URL}/suppliers/{code}/stock?skus=a,b,c   (Bearer SUPPLIER_API_KEY)
 *   → 200 [{ sku, available, updatedAt }]
 *
 * {code} is the supplier's external code = its organization slug. At most 200 SKUs per request, so longer lists go in
 * several requests. The answer is EXTERNAL input: it is validated, and anything unexpected (a non-2xx status, a
 * timeout, a body of the wrong shape) is a `SupplierApiError` — the caller decides what "no answer" means.
 *
 * Used by the stock-sync job (D7-B3, 5 s timeout) and later by the checkout's stock check (D9-B1, 2–3 s in a web
 * request, rule 11).
 */
import { z } from "zod";
import { env } from "@/env.core";

export const MAX_SKUS_PER_REQUEST = 200;

export class SupplierApiError extends Error {
  override name = "SupplierApiError";
}

const stockAnswer = z.array(
  z.object({
    sku: z.string().min(1).max(64),
    available: z.number().int().min(0),
  }),
);

/** The SKU → available quantity of a validated answer; throws `SupplierApiError` on anything else. */
export function parseStockAnswer(body: unknown): Map<string, number> {
  const parsed = stockAnswer.safeParse(body);
  if (!parsed.success) {
    throw new SupplierApiError("the stock answer has an unexpected shape");
  }
  return new Map(parsed.data.map((row) => [row.sku, row.available]));
}

/** `{SUPPLIER_API_URL}/suppliers/{code}/{path}` — shared with the order submission (orders-api.ts). */
export function supplierApiUrl(supplierCode: string, path: string): URL {
  return new URL(
    `suppliers/${encodeURIComponent(supplierCode)}/${path}`,
    env.SUPPLIER_API_URL.endsWith("/")
      ? env.SUPPLIER_API_URL
      : `${env.SUPPLIER_API_URL}/`,
  );
}

/** Available quantity per SKU, as the supplier says now. SKUs the answer does not mention are simply missing. */
export async function fetchSupplierStock(
  supplierCode: string,
  skus: readonly string[],
  options: { timeoutMs: number },
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  const unique = [...new Set(skus)];
  for (let i = 0; i < unique.length; i += MAX_SKUS_PER_REQUEST) {
    const chunk = unique.slice(i, i + MAX_SKUS_PER_REQUEST);
    const url = supplierApiUrl(supplierCode, "stock");
    url.searchParams.set("skus", chunk.join(","));

    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${env.SUPPLIER_API_KEY}` },
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      throw new SupplierApiError(
        `the stock API did not answer (${(error as Error).name})`,
      );
    }
    if (!response.ok) {
      throw new SupplierApiError(`the stock API answered ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new SupplierApiError("the stock answer is not JSON");
    }
    for (const [sku, available] of parseStockAnswer(body)) {
      result.set(sku, available);
    }
  }
  return result;
}
