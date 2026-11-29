/**
 * `getProductDetail(tx, actor, productId)` — the product page (matrix: `product.view`).
 *
 * D7-B2a: the final signature with a STUB body, so the page (D7-A2) can be written now: it always answers NotFound.
 * The real query arrives with D7-B2b. It reads Postgres only, as the actor, so RLS decides what is visible: any
 * supplier's active product of an approved supplier, and the actor's own products in any status. Anything else
 * (another supplier's draft, a malformed or unknown id) is NotFound.
 */
import type { ProductDetail } from "@/lib/schemas/search";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { NotFound } from "./errors";
import { assertCan } from "./policy";

export async function getProductDetail(
  _tx: Tx,
  actor: Actor,
  productId: string,
): Promise<ProductDetail> {
  assertCan(actor, "product.view");
  void productId; // the stub ignores it
  throw new NotFound();
}
