/**
 * Checkout services (matrix: cart.view for the view, checkout.placeOrder for the order) — D9-B1, decision 11.8 as
 * changed by decision 012 §4 and §7.
 *
 * Why not `(tx, actor, input)` like the domain services (rule 2): both functions first ask every supplier's stock API
 * — an external call, which must never run inside a transaction (rule 11). So, like `searchProducts`, they take the
 * actor and open their own transactions (`withTx(actor)`): the cart is read, the transaction ends, THEN the suppliers
 * are asked. The Server Action resolves the actor and calls them; it opens no transaction itself.
 *
 * placeOrder (D9-B1c, decision 11.8): idempotency → a fresh stock check (no transaction open) → ONE transaction that
 * locks the cart lines, rebuilds the view from the cart as it is NOW (with the stock answers just received) and
 * compares it with what the buyer confirmed; anything different rolls back and answers `changed` with that view.
 * Otherwise `createOrder` writes the order and the ordered lines leave the cart. When the order has a platform part,
 * the card payment is started AFTER that commit (D11-B2, `startCardPayment`) and its hosted-page URL is answered.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  placeOrderSchema,
  type CheckoutGroup,
  type CheckoutGroupAvailability,
  type CheckoutLine,
  type CheckoutLineStock,
  type CheckoutView,
  type PlaceOrderInput,
  type PlaceOrderResult,
  type PlacedOrder,
  type PurchaseMode,
} from "@/lib/schemas/checkout";
import type { CartView } from "@/lib/schemas/cart";
import { compareSubOrderNumbers } from "@/lib/orders/sub-order-number";
import {
  cartItems,
  carts,
  orders,
  organization,
  orgProfiles,
  subOrders,
} from "@/server/db/schema";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { getCart, quantityProblem } from "@/server/domain/cart";
import { createOrder } from "@/server/domain/create-order";
import { NotFound, Validation } from "@/server/domain/errors";
import { lineAmounts, sumAmounts } from "@/server/domain/money";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";
import { getLogger } from "@/server/logger";
import {
  startCardPayment,
  type PaymentDeps,
} from "@/server/payments/pay-order";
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
      priceSource: line.priceSource,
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

// ───────────────────────── placeOrder ─────────────────────────

type PlaceOrderData = ReturnType<typeof placeOrderSchema.parse>;

/** Thrown inside the checkout transaction to roll it back and answer `changed` with this view. */
class CheckoutChanged extends Error {
  constructor(readonly view: CheckoutView) {
    super("the checkout changed");
  }
}

const IDEMPOTENCY_INDEX = "orders_buyer_idempotency_uq";

/**
 * The hash of what is ordered (decision 11.8 step 2): groups sorted by supplier, lines by product, so the same order
 * sent in another order of groups is the same request. The key itself is not part of it.
 */
export function requestHashOf(input: PlaceOrderData): string {
  const canonical = {
    deliveryLocationId: input.deliveryLocationId,
    groups: [...input.groups]
      .sort((a, b) => a.supplierOrgId.localeCompare(b.supplierOrgId))
      .map((group) => ({
        supplierOrgId: group.supplierOrgId,
        mode: group.mode,
        lines: [...group.lines]
          .sort((a, b) => a.productId.localeCompare(b.productId))
          .map((l) => [
            l.productId,
            l.quantity,
            l.unitPriceCents,
            l.vatRateBps,
          ]),
      })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/**
 * Does the view (built from the cart and the stock NOW) still show exactly what the buyer confirmed? Every ordered
 * group must exist, be orderable (`ok`), allow the chosen mode, and hold the same lines — no line more or less, the
 * same quantities, the same net unit prices and the same VAT rates (A2: the gross confirmed is the gross charged).
 */
export function confirmedMatches(
  input: PlaceOrderData,
  view: CheckoutView,
): boolean {
  return input.groups.every((wanted) => {
    const group = view.groups.find(
      (g) => g.supplierOrgId === wanted.supplierOrgId,
    );
    if (!group || group.availability !== "ok") return false;
    if (!group.modes.includes(wanted.mode)) return false;
    if (group.lines.length !== wanted.lines.length) return false;
    return wanted.lines.every((line) => {
      const now = group.lines.find((l) => l.productId === line.productId);
      return (
        now !== undefined &&
        now.quantity === line.quantity &&
        now.unitPriceCents === line.unitPriceCents &&
        now.vatRateBps === line.vatRateBps
      );
    });
  });
}

/** An order of this buyer placed with this key: the same request → the order; another request → Validation. */
async function orderForKey(
  tx: Tx,
  actor: Actor,
  input: PlaceOrderData,
  requestHash: string,
): Promise<PlacedOrder | null> {
  const [existing] = await tx
    .select({ id: orders.id, requestHash: orders.requestHash })
    .from(orders)
    .where(
      and(
        eq(orders.buyerOrgId, actor.orgId),
        eq(orders.idempotencyKey, input.idempotencyKey),
      ),
    );
  if (!existing) return null;
  if (existing.requestHash !== requestHash) {
    throw new Validation(undefined, {
      idempotencyKey: ["This key was already used for a different order."],
    });
  }
  return loadPlacedOrder(tx, existing.id);
}

/** A placed order as `placeOrder` answers it (also for a repeated request). */
async function loadPlacedOrder(tx: Tx, orderId: string): Promise<PlacedOrder> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new NotFound();
  const subs = await tx
    .select({
      id: subOrders.id,
      number: subOrders.number,
      supplierOrgId: subOrders.supplierOrgId,
      supplierName: orgProfiles.legalName,
      mode: subOrders.mode,
      grossCents: subOrders.grossCents,
    })
    .from(subOrders)
    .leftJoin(
      orgProfiles,
      eq(orgProfiles.organizationId, subOrders.supplierOrgId),
    )
    .where(eq(subOrders.orderId, orderId));
  // By the numeric suffix: as plain text `-10` would come before `-2`.
  subs.sort((a, b) => compareSubOrderNumbers(a.number, b.number));
  const sumOf = (mode: PurchaseMode) =>
    subs
      .filter((s) => s.mode === mode)
      .reduce((sum, s) => sum + s.grossCents, 0);
  return {
    id: order.id,
    number: order.number,
    subOrders: subs.map((s) => ({ ...s, supplierName: s.supplierName ?? "" })),
    netCents: order.netCents,
    vatCents: order.vatCents,
    grossCents: order.grossCents,
    platformGrossCents: sumOf("platform"),
    directGrossCents: sumOf("direct"),
    paymentRedirectUrl: null,
  };
}

/** Is this the unique index on (buyer, idempotency key)? Then another request with the same key won the race. */
function isIdempotencyRace(error: unknown): boolean {
  const cause = (
    error as { cause?: { code?: string; constraint?: string } } | null
  )?.cause;
  return cause?.code === "23505" && cause.constraint === IDEMPOTENCY_INDEX;
}

/** The checkout transaction (decision 11.8 steps 2–8). Throws `CheckoutChanged` to roll back with a fresh view. */
async function checkoutTransaction(
  actor: Actor,
  input: PlaceOrderData,
  requestHash: string,
  stock: ReadonlyMap<string, SupplierStock>,
): Promise<PlacedOrder> {
  return withTx(actor, async (tx) => {
    // Two checkouts of one cart take turns here; the second one then sees the first one's result.
    await tx
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.buyerOrgId, actor.orgId))
      .for("update");
    // A request with the same key that held the lock before us has committed by now.
    const already = await orderForKey(tx, actor, input, requestHash);
    if (already) return already;

    const cart = await getCart(tx, actor);
    const view = buildCheckoutView(cart, stock);
    if (!confirmedMatches(input, view)) throw new CheckoutChanged(view);

    // Quantities were checked when the lines went in; the product's minimum or step may have changed since.
    const cartLine = new Map(
      cart.groups.flatMap((g) => g.lines).map((l) => [l.productId, l]),
    );
    const fieldErrors: Record<string, string[]> = {};
    input.groups.forEach((group, g) =>
      group.lines.forEach((line, l) => {
        const problem = quantityProblem(
          line.quantity,
          cartLine.get(line.productId)!,
        );
        if (problem) fieldErrors[`groups.${g}.lines.${l}.quantity`] = [problem];
      }),
    );
    if (Object.keys(fieldErrors).length > 0) {
      throw new Validation(undefined, fieldErrors);
    }

    const modeOf = new Map(input.groups.map((g) => [g.supplierOrgId, g.mode]));
    const ordered = view.groups.filter((g) => modeOf.has(g.supplierOrgId));
    const placed = await createOrder(tx, actor, {
      source: "cart",
      idempotencyKey: input.idempotencyKey,
      requestHash,
      deliveryLocationId: input.deliveryLocationId,
      groups: ordered.map((group) => ({
        supplierOrgId: group.supplierOrgId,
        supplierName: group.supplierName,
        mode: modeOf.get(group.supplierOrgId)!,
        lines: group.lines,
      })),
    });

    // The ordered lines leave the cart; the groups not ordered stay.
    const orderedProducts = ordered.flatMap((g) =>
      g.lines.map((l) => l.productId),
    );
    await tx
      .delete(cartItems)
      .where(
        and(
          eq(cartItems.buyerOrgId, actor.orgId),
          inArray(cartItems.productId, orderedProducts),
        ),
      );
    await tx
      .update(carts)
      .set({ updatedAt: new Date() })
      .where(eq(carts.buyerOrgId, actor.orgId));
    return placed;
  });
}

/** Places one order from the chosen groups — or answers `changed` with a fresh view (nothing ordered). */
export async function placeOrder(
  actor: Actor,
  rawInput: PlaceOrderInput,
  deps: PaymentDeps = {},
): Promise<PlaceOrderResult> {
  assertCan(actor, "checkout.placeOrder");
  const input = parseInput(placeOrderSchema, rawInput);
  const result = await placeOrderOnly(actor, input);
  if (result.status !== "placed" || result.order.platformGrossCents === 0) {
    return result;
  }
  return {
    status: "placed",
    order: {
      ...result.order,
      paymentRedirectUrl: await paymentRedirectOf(actor, result.order, deps),
    },
  };
}

/**
 * After the order committed (D11-B2): start the card payment of its platform part. The order exists whatever happens
 * here, so nothing is thrown — without a URL the order page offers "Platite" (payOrder). A repeated request picks up
 * the same open attempt, so a double click never starts a second payment. Also used after accepting an RFQ quote
 * (S5-B2).
 */
export async function paymentRedirectOf(
  actor: Actor,
  order: PlacedOrder,
  deps: PaymentDeps,
): Promise<string | null> {
  try {
    const payment = await startCardPayment(actor, order.id, deps);
    return payment.status === "redirect" ? payment.redirectUrl : null;
  } catch (error) {
    log.error(
      { orderId: order.id, err: error },
      "card payment not started after the checkout",
    );
    return null;
  }
}

async function placeOrderOnly(
  actor: Actor,
  input: PlaceOrderData,
): Promise<PlaceOrderResult> {
  const requestHash = requestHashOf(input);

  // A repeated request (double click, lost answer) gets its order back without asking any supplier again.
  const replay = await withTx(actor, (tx) =>
    orderForKey(tx, actor, input, requestHash),
  );
  if (replay) return { status: "placed", order: replay };

  // The stock check, with no transaction open (rule 11): the whole cart, so a `changed` view is complete.
  const { cart, requests } = await loadCart(actor);
  const stock = await checkSupplierStock(requests);
  const view = buildCheckoutView(cart, stock);
  if (!confirmedMatches(input, view)) {
    return { status: "changed", checkout: view };
  }

  try {
    const order = await checkoutTransaction(actor, input, requestHash, stock);
    return { status: "placed", order };
  } catch (error) {
    if (error instanceof CheckoutChanged) {
      return { status: "changed", checkout: error.view };
    }
    if (isIdempotencyRace(error)) {
      const winner = await withTx(actor, (tx) =>
        orderForKey(tx, actor, input, requestHash),
      );
      if (winner) return { status: "placed", order: winner };
    }
    throw error;
  }
}
