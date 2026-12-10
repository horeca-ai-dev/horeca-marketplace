/**
 * Cart services (matrix: cart.view / .addItem / .updateItem / .removeItem) — D8-B1, decision 11.1.
 *
 * One cart per BUYER ORGANIZATION, shared by all its members; created on the first add. A product is one line
 * (`UNIQUE (cart_id, product_id)`). Every function is `(tx, actor, input)` inside the caller's `withTx(actor)`, so RLS
 * (`carts_own`, `cart_items_own`, `products_read`) is the second line behind `assertCan`.
 *
 * Rules checked here:
 *   - only a product the buyer can SEE can be added or changed: active, of an approved supplier (RLS) → else NotFound
 *   - the line's quantity is ≥ the product's minimum, a multiple of its step and ≤ MAX_ORDER_QUANTITY → else
 *     Validation, and nothing is saved (the transaction rolls back)
 *   - the price comes from the PricingResolver for the line's quantity (S1: a tier depends on it); `unit_price_cents_seen`
 *     records the price for the NEW quantity on add / update, so reaching a tier is never "price changed" — only a
 *     change the buyer did not make is; the checkout (D9-B1) compares the price again inside its transaction
 *
 * Money (rule 7): line and group totals are net and computed only by `money.ts` (`lineAmounts`, `sumAmounts`).
 */
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import {
  addCartItemSchema,
  removeCartItemSchema,
  updateCartItemSchema,
  type AddCartItemInput,
  type AvailableCartLine,
  type CartSupplierGroup,
  type CartView,
  type RemoveCartItemInput,
  type UpdateCartItemInput,
} from "@/lib/schemas/cart";
import { MAX_ORDER_QUANTITY } from "@/lib/schemas/product";
import {
  cartItems,
  carts,
  orgProfiles,
  productImages,
  productStock,
  products,
} from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { loadAgreementStates } from "./agreements";
import { NotFound, Validation } from "./errors";
import { lineAmounts, sumAmounts } from "./money";
import { assertCan } from "./policy";
import { resolveUnitPrices } from "./pricing";
import { stockBadgeOf } from "./stock";
import { parseInput } from "./validation";

type OrderableProduct = {
  id: string;
  basePriceCents: number;
  minOrderQty: number;
  orderStep: number;
};

/** Why a quantity is not allowed for this product, or `null` when it is. Pure. */
export function quantityProblem(
  quantity: number,
  product: { minOrderQty: number; orderStep: number },
): string | null {
  if (!Number.isInteger(quantity) || quantity < product.minOrderQty) {
    return `The minimum order quantity is ${product.minOrderQty}.`;
  }
  if (quantity % product.orderStep !== 0) {
    return `The quantity must be a multiple of ${product.orderStep}.`;
  }
  if (quantity > MAX_ORDER_QUANTITY) {
    return `The quantity can be at most ${MAX_ORDER_QUANTITY}.`;
  }
  return null;
}

function assertQuantity(quantity: number, product: OrderableProduct) {
  const problem = quantityProblem(quantity, product);
  if (problem) throw new Validation(undefined, { quantity: [problem] });
}

/** A product this buyer may put in the cart: visible through RLS and active. Anything else is NotFound. */
async function loadOrderableProduct(
  tx: Tx,
  productId: string,
): Promise<OrderableProduct> {
  const [product] = await tx
    .select({
      id: products.id,
      status: products.status,
      basePriceCents: products.basePriceCents,
      minOrderQty: products.minOrderQty,
      orderStep: products.orderStep,
    })
    .from(products)
    .where(eq(products.id, productId));
  if (!product || product.status !== "active") throw new NotFound();
  return product;
}

async function loadCart(tx: Tx, actor: Actor) {
  const [cart] = await tx
    .select({ id: carts.id })
    .from(carts)
    .where(eq(carts.buyerOrgId, actor.orgId));
  return cart;
}

async function ensureCart(tx: Tx, actor: Actor): Promise<{ id: string }> {
  await tx
    .insert(carts)
    .values({ buyerOrgId: actor.orgId })
    .onConflictDoNothing({ target: carts.buyerOrgId });
  const cart = await loadCart(tx, actor);
  if (!cart) throw new Error("the cart could not be created");
  return cart;
}

async function unitPriceOf(
  tx: Tx,
  actor: Actor,
  product: OrderableProduct,
  quantity: number,
): Promise<number> {
  const prices = await resolveUnitPrices(tx, actor, [
    { id: product.id, basePriceCents: product.basePriceCents, quantity },
  ]);
  return prices.get(product.id)!.unitPriceCents;
}

const touch = (tx: Tx, cartId: string) =>
  tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));

// ───────────────────────── services ─────────────────────────

/** The buyer organization's cart, grouped by supplier, each group with its contract state. */
export async function getCart(tx: Tx, actor: Actor): Promise<CartView> {
  assertCan(actor, "cart.view");
  const empty: CartView = {
    groups: [],
    unavailableLines: [],
    lineCount: 0,
    totalCents: 0,
  };
  const cart = await loadCart(tx, actor);
  if (!cart) return empty;

  const lines = await tx
    .select({
      productId: cartItems.productId,
      quantity: cartItems.quantity,
      unitPriceCentsSeen: cartItems.unitPriceCentsSeen,
    })
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(cartItems.addedAt), asc(cartItems.id));
  if (lines.length === 0) return empty;

  // RLS shows only products the buyer may see; the rest of the lines are "unavailable".
  const productRows = (
    await tx
      .select()
      .from(products)
      .where(
        inArray(
          products.id,
          lines.map((l) => l.productId),
        ),
      )
  ).filter((p) => p.status === "active");
  const productOf = new Map(productRows.map((p) => [p.id, p]));
  const visibleIds = productRows.map((p) => p.id);
  const supplierIds = [...new Set(productRows.map((p) => p.supplierOrgId))];

  // One transaction runs one query at a time, so these are read one after the other.
  const names =
    supplierIds.length === 0
      ? []
      : await tx
          .select({
            id: orgProfiles.organizationId,
            name: orgProfiles.legalName,
          })
          .from(orgProfiles)
          .where(inArray(orgProfiles.organizationId, supplierIds));
  const stockRows =
    visibleIds.length === 0
      ? []
      : await tx
          .select({
            productId: productStock.productId,
            status: productStock.status,
            availableQty: productStock.availableQty,
          })
          .from(productStock)
          .where(inArray(productStock.productId, visibleIds));
  const imageRows =
    visibleIds.length === 0
      ? []
      : await tx
          // DISTINCT ON keeps the first row per product in the ORDER BY: its lowest `ready` position.
          .selectDistinctOn([productImages.productId], {
            productId: productImages.productId,
            imageId: productImages.id,
            alt: productImages.alt,
          })
          .from(productImages)
          .where(
            and(
              inArray(productImages.productId, visibleIds),
              eq(productImages.status, "ready"),
            ),
          )
          .orderBy(asc(productImages.productId), asc(productImages.position));
  const prices = await resolveUnitPrices(
    tx,
    actor,
    lines.flatMap((line) => {
      const product = productOf.get(line.productId);
      return product
        ? [
            {
              id: product.id,
              basePriceCents: product.basePriceCents,
              quantity: line.quantity,
            },
          ]
        : [];
    }),
  );
  const agreements = await loadAgreementStates(tx, actor.orgId, supplierIds);
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const stockOf = new Map(stockRows.map((s) => [s.productId, s]));
  const imageOf = new Map(imageRows.map((i) => [i.productId, i]));

  const groups = new Map<string, CartSupplierGroup>();
  const view: CartView = { ...empty, lineCount: lines.length };
  for (const line of lines) {
    const product = productOf.get(line.productId);
    if (!product) {
      view.unavailableLines.push({
        available: false,
        productId: line.productId,
        quantity: line.quantity,
      });
      continue;
    }
    const { unitPriceCents, source: priceSource } = prices.get(product.id)!;
    const image = imageOf.get(product.id);
    const cartLine: AvailableCartLine = {
      available: true,
      productId: product.id,
      sku: product.sku,
      name: product.name,
      brand: product.brand,
      unit: product.unit,
      quantity: line.quantity,
      minOrderQty: product.minOrderQty,
      orderStep: product.orderStep,
      unitPriceCents,
      priceSource,
      basePriceCents: product.basePriceCents,
      unitPriceCentsSeen: line.unitPriceCentsSeen,
      priceChanged: unitPriceCents !== line.unitPriceCentsSeen,
      lineTotalCents: lineAmounts({
        unitPriceCents,
        quantity: line.quantity,
        vatRateBps: product.vatRateBps,
      }).netCents,
      vatRateBps: product.vatRateBps,
      stock: stockBadgeOf(stockOf.get(product.id)),
      mainImage: image ? { imageId: image.imageId, alt: image.alt } : null,
    };
    let group = groups.get(product.supplierOrgId);
    if (!group) {
      group = {
        supplierOrgId: product.supplierOrgId,
        supplierName: nameOf.get(product.supplierOrgId) ?? "",
        agreement: agreements.get(product.supplierOrgId) ?? {
          status: "none",
        },
        lines: [],
        subtotalCents: 0,
      };
      groups.set(product.supplierOrgId, group);
    }
    group.lines.push(cartLine);
  }

  view.groups = [...groups.values()]
    .map((group) => ({
      ...group,
      subtotalCents: sumNet(group.lines),
    }))
    .sort((a, b) => a.supplierName.localeCompare(b.supplierName, "sr-Latn-ME"));
  view.totalCents = sumNet(view.groups.flatMap((g) => g.lines));
  return view;
}

/** Number of lines in the cart (the unavailable ones included) — the light query for the header badge. */
export async function getCartCount(tx: Tx, actor: Actor): Promise<number> {
  assertCan(actor, "cart.view");
  const [row] = await tx
    .select({ n: count() })
    .from(cartItems)
    .innerJoin(carts, eq(carts.id, cartItems.cartId))
    .where(eq(carts.buyerOrgId, actor.orgId));
  return row?.n ?? 0;
}

/** Adds to the product's line (creating the cart and the line as needed); answers the whole cart. */
export async function addCartItem(
  tx: Tx,
  actor: Actor,
  rawInput: AddCartItemInput,
): Promise<CartView> {
  assertCan(actor, "cart.addItem");
  const input = parseInput(addCartItemSchema, rawInput);
  const product = await loadOrderableProduct(tx, input.productId);
  const cart = await ensureCart(tx, actor);

  // One statement, so two members adding at the same time both count: the database adds to the stored quantity.
  const [line] = await tx
    .insert(cartItems)
    .values({
      cartId: cart.id,
      buyerOrgId: actor.orgId,
      productId: product.id,
      quantity: input.quantity,
      // Replaced below by the price for the line's final quantity.
      unitPriceCentsSeen: product.basePriceCents,
      addedByUserId: actor.userId,
    })
    .onConflictDoUpdate({
      target: [cartItems.cartId, cartItems.productId],
      set: {
        quantity: sql`${cartItems.quantity} + excluded.quantity`,
        updatedAt: new Date(),
      },
    })
    .returning({ id: cartItems.id, quantity: cartItems.quantity });
  // The rule applies to the line as it is now; a Validation error rolls the insert back.
  assertQuantity(line!.quantity, product);
  // The price the buyer sees now is the one for the whole line (a tier may just have been reached).
  await tx
    .update(cartItems)
    .set({
      unitPriceCentsSeen: await unitPriceOf(tx, actor, product, line!.quantity),
    })
    .where(eq(cartItems.id, line!.id));
  await touch(tx, cart.id);
  return getCart(tx, actor);
}

/** Sets the line to an exact quantity (and confirms the current price); answers the whole cart. */
export async function updateCartItem(
  tx: Tx,
  actor: Actor,
  rawInput: UpdateCartItemInput,
): Promise<CartView> {
  assertCan(actor, "cart.updateItem");
  const input = parseInput(updateCartItemSchema, rawInput);
  const cart = await loadCart(tx, actor);
  if (!cart) throw new NotFound();
  const product = await loadOrderableProduct(tx, input.productId);
  assertQuantity(input.quantity, product);
  const unitPriceCents = await unitPriceOf(tx, actor, product, input.quantity);

  const updated = await tx
    .update(cartItems)
    .set({
      quantity: input.quantity,
      unitPriceCentsSeen: unitPriceCents,
      updatedAt: new Date(),
    })
    .where(
      and(eq(cartItems.cartId, cart.id), eq(cartItems.productId, product.id)),
    )
    .returning({ id: cartItems.id });
  if (updated.length === 0) throw new NotFound();
  await touch(tx, cart.id);
  return getCart(tx, actor);
}

/** Removes the product's line — also an unavailable one; removing a line that is not there is not an error. */
export async function removeCartItem(
  tx: Tx,
  actor: Actor,
  rawInput: RemoveCartItemInput,
): Promise<CartView> {
  assertCan(actor, "cart.removeItem");
  const input = parseInput(removeCartItemSchema, rawInput);
  const cart = await loadCart(tx, actor);
  if (cart) {
    const removed = await tx
      .delete(cartItems)
      .where(
        and(
          eq(cartItems.cartId, cart.id),
          eq(cartItems.productId, input.productId),
        ),
      )
      .returning({ id: cartItems.id });
    if (removed.length > 0) await touch(tx, cart.id);
  }
  return getCart(tx, actor);
}

// ───────────────────────── helpers ─────────────────────────

/** Net total of lines: the lines' net amounts summed by money.ts (never re-rounded). */
function sumNet(lines: readonly AvailableCartLine[]): number {
  return sumAmounts(
    lines.map((l) => ({
      netCents: l.lineTotalCents,
      vatCents: 0,
      grossCents: 0,
    })),
  ).netCents;
}
