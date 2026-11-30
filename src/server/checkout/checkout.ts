/**
 * Checkout services (matrix: cart.view for the view, checkout.placeOrder for the order) — D9-B1, decision 11.8 as
 * changed by decision 012 §4 and §7.
 *
 * Why not `(tx, actor, input)` like the domain services (rule 2): both functions first ask every supplier's stock API
 * — an external call, which must never run inside a transaction (rule 11). So, like `searchProducts`, they take the
 * actor and open their own transactions (`withTx(actor)`): the cart is read, the transaction ends, THEN the suppliers
 * are asked. The Server Action resolves the actor and calls them; it opens no transaction itself.
 *
 * D9-B1b: `getCheckout` is real. `placeOrder` is still a stub (validates, then "not implemented") until D9-B1c, which
 * reuses `buildCheckoutView` and `checkSupplierStock` for its fresh check before the checkout transaction.
 */
import { inArray } from "drizzle-orm";
import {
  placeOrderSchema,
  type CheckoutGroup,
  type CheckoutGroupAvailability,
  type CheckoutLine,
  type CheckoutLineStock,
  type CheckoutView,
  type PlaceOrderInput,
  type PlaceOrderResult,
  type PurchaseMode,
} from "@/lib/schemas/checkout";
import type { CartView } from "@/lib/schemas/cart";
import { organization } from "@/server/db/schema";
import { withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { getCart } from "@/server/domain/cart";
import { lineAmounts, sumAmounts } from "@/server/domain/money";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";
import { getLogger } from "@/server/logger";
import {
  fetchSupplierStock,
  SupplierApiError,
} from "@/server/suppliers/stock-api";

const log = getLogger("checkout");

/** Rule 11: an external call in a web request waits 2–3 s at most. */
export const CHECKOUT_STOCK_TIMEOUT_MS = 2_500;

/** One supplier's answer: the available quantity per SKU, or no usable answer at all (down, timeout, bad body). */
export type SupplierStock =
  | { answered: true; available: ReadonlyMap<string, number> }
  | { answered: false };

/** A supplier to ask: its org id, its external code at the stock API (the organization slug) and the SKUs. */
export type StockRequest = {
  supplierOrgId: string;
  code: string;
  skus: string[];
};

const notImplemented = (name: string) =>
  new Error(`${name} is not implemented yet (D9-B1)`);

// ───────────────────────── pure parts ─────────────────────────

function lineStock(
  stock: SupplierStock,
  sku: string,
  quantity: number,
): CheckoutLineStock {
  if (!stock.answered) return "unknown";
  const available = stock.available.get(sku);
  if (available === undefined) return "unknown";
  return available >= quantity ? "ok" : "insufficient";
}

/**
 * A group can be ordered only when the supplier answered for every line with enough stock. A short line wins over an
 * unknown one: the buyer can act on it (lower the quantity, remove the line); "unknown" only says "try later".
 */
function groupAvailability(
  stock: SupplierStock,
  lines: readonly CheckoutLine[],
): CheckoutGroupAvailability {
  if (!stock.answered) return "unknown";
  if (lines.some((l) => l.stock === "insufficient")) return "out_of_stock";
  if (lines.some((l) => l.stock === "unknown")) return "unknown";
  return "ok";
}

/**
 * The checkout view from the cart and the suppliers' stock answers. Pure: the same cart and answers always give the
 * same view, so `placeOrder` can compare what the buyer confirmed with a view built the same way. VAT is computed and
 * rounded per line (money.ts); every total is a sum of the rounded lines. The cart's unavailable lines are left out.
 */
export function buildCheckoutView(
  cart: CartView,
  stock: ReadonlyMap<string, SupplierStock>,
): CheckoutView {
  const groups: CheckoutGroup[] = cart.groups.map((group) => {
    const answer = stock.get(group.supplierOrgId) ?? { answered: false };
    const lines: CheckoutLine[] = group.lines.map((line) => ({
      productId: line.productId,
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      priceChanged: line.priceChanged,
      vatRateBps: line.vatRateBps,
      ...lineAmounts({
        unitPriceCents: line.unitPriceCents,
        quantity: line.quantity,
        vatRateBps: line.vatRateBps,
      }),
      stock: lineStock(answer, line.sku, line.quantity),
    }));
    const modes: PurchaseMode[] =
      group.agreement.status === "active"
        ? ["direct", "platform"]
        : ["platform"];
    return {
      supplierOrgId: group.supplierOrgId,
      supplierName: group.supplierName,
      agreement: group.agreement,
      modes,
      availability: groupAvailability(answer, lines),
      lines,
      ...sumAmounts(lines),
    };
  });
  return { groups, ...sumAmounts(groups) };
}

// ───────────────────────── the stock check ─────────────────────────

/**
 * Asks every supplier at the SAME time (the slowest one sets the wait, not the sum), each with the checkout timeout.
 * A supplier that does not answer usably is `{ answered: false }`; the others are not affected. Never call this
 * inside a transaction (rule 11).
 */
export async function checkSupplierStock(
  requests: readonly StockRequest[],
): Promise<Map<string, SupplierStock>> {
  const answers = await Promise.all(
    requests.map(async (request): Promise<[string, SupplierStock]> => {
      try {
        const available = await fetchSupplierStock(request.code, request.skus, {
          timeoutMs: CHECKOUT_STOCK_TIMEOUT_MS,
        });
        return [request.supplierOrgId, { answered: true, available }];
      } catch (error) {
        if (!(error instanceof SupplierApiError)) throw error;
        log.warn(
          { supplierOrgId: request.supplierOrgId, reason: error.message },
          "stock check at checkout: no answer from the supplier",
        );
        return [request.supplierOrgId, { answered: false }];
      }
    }),
  );
  return new Map(answers);
}

/** The cart as the actor sees it, and the external code of each of its suppliers — one short transaction. */
async function loadCart(
  actor: Actor,
): Promise<{ cart: CartView; requests: StockRequest[] }> {
  return withTx(actor, async (tx) => {
    const cart = await getCart(tx, actor);
    const supplierIds = cart.groups.map((g) => g.supplierOrgId);
    // `organization` is Better Auth's table (no RLS); the ids come from the actor's own, RLS-filtered cart.
    const codes =
      supplierIds.length === 0
        ? []
        : await tx
            .select({ id: organization.id, code: organization.slug })
            .from(organization)
            .where(inArray(organization.id, supplierIds));
    const codeOf = new Map(codes.map((c) => [c.id, c.code]));
    const requests = cart.groups.flatMap((group) => {
      const code = codeOf.get(group.supplierOrgId);
      return code
        ? [
            {
              supplierOrgId: group.supplierOrgId,
              code,
              skus: group.lines.map((l) => l.sku),
            },
          ]
        : [];
    });
    return { cart, requests };
  });
}

// ───────────────────────── services ─────────────────────────

/** The cart's supplier groups with VAT, contract state, allowed modes and a fresh stock answer per group. */
export async function getCheckout(actor: Actor): Promise<CheckoutView> {
  assertCan(actor, "cart.view");
  const { cart, requests } = await loadCart(actor);
  // The transaction above has ended: now the external calls.
  const stock = await checkSupplierStock(requests);
  return buildCheckoutView(cart, stock);
}

/** Places one order from the chosen groups — or answers `changed` with a fresh view (nothing ordered). */
export async function placeOrder(
  actor: Actor,
  rawInput: PlaceOrderInput,
): Promise<PlaceOrderResult> {
  assertCan(actor, "checkout.placeOrder");
  parseInput(placeOrderSchema, rawInput);
  throw notImplemented("placeOrder");
}
