/**
 * Stretch S1 (S1-B1, ADR 017): the supplier's volume price tiers and buyer-specific prices. Contract:
 * `src/lib/schemas/pricing.ts`. The price a line gets is decided elsewhere — `resolveUnitPrices` (pricing.ts).
 *
 * PART 1 = STUBS WITH THE FINAL SIGNATURES (issue 337), so the editor and the displays (S1-A1) can be built now. The
 * checks are already the real ones — policy, input, own product, supplier not suspended, product not archived, an
 * active contract with the buyer, an end date that has not passed — but nothing is stored yet (the tables come with
 * migration 0014, part 2):
 *   - `getProductPricing` answers the product's base price with no tiers and no buyer prices;
 *   - `setPriceTiers` answers the tiers it was given, sorted, without storing them;
 *   - `createBuyerPrice` answers the price it would store, with a fresh id;
 *   - `deleteBuyerPrice` answers NotFound for every id (no price exists yet).
 */
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { APP_TIME_ZONE } from "@/i18n/config";
import {
  type BuyerPriceState,
  type BuyerPriceView,
  type CreateBuyerPriceInput,
  type DeleteBuyerPriceInput,
  type PriceTier,
  type ProductPricingView,
  type SetPriceTiersInput,
  createBuyerPriceSchema,
  deleteBuyerPriceSchema,
  setPriceTiersSchema,
} from "@/lib/schemas/pricing";
import { orgProfiles, products, supplierAgreements } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { Conflict, NotFound, Validation } from "./errors";
import { assertCan } from "./policy";
import { assertSupplierNotSuspended } from "./products";
import { parseInput } from "./validation";

// ───────────────────────── helpers ─────────────────────────

/** Today's date in Podgorica as `YYYY-MM-DD`, from the database clock (the same clock checkout uses). */
export async function todayInAppTimeZone(tx: Tx): Promise<string> {
  const result = await tx.execute<{ today: string }>(
    sql`select to_char((now() at time zone ${APP_TIME_ZONE})::date, 'YYYY-MM-DD') as today`,
  );
  return result.rows[0]!.today;
}

/** Where a period stands on `today`; ISO dates compare correctly as strings. Both ends are included. */
export function buyerPriceState(
  validFrom: string,
  validTo: string | null,
  today: string,
): BuyerPriceState {
  if (today < validFrom) return "upcoming";
  if (validTo !== null && today > validTo) return "ended";
  return "current";
}

const byMinQuantity = (a: PriceTier, b: PriceTier) =>
  a.minQuantity - b.minQuantity;

/**
 * The actor's own product that may get prices: own (else NotFound — never reveal another supplier's product) and not
 * archived (409, like `updateProduct`). The caller has checked the supplier is not suspended.
 */
async function loadOwnPricedProduct(tx: Tx, actor: Actor, productId: string) {
  const [product] = await tx
    .select({
      id: products.id,
      supplierOrgId: products.supplierOrgId,
      status: products.status,
      basePriceCents: products.basePriceCents,
    })
    .from(products)
    .where(
      and(eq(products.id, productId), eq(products.supplierOrgId, actor.orgId)),
    );
  if (!product) throw new NotFound();
  if (product.status === "archived") {
    throw new Conflict("An archived product has no prices. Restore it first.");
  }
  return product;
}

// ───────────────────────── services ─────────────────────────

/**
 * The price editor of one product: its own supplier, or the platform (read only). A buyer — even one with a price on
 * this product — and another supplier get NotFound; a malformed id too (it comes from a URL).
 */
export async function getProductPricing(
  tx: Tx,
  actor: Actor,
  productId: string,
): Promise<ProductPricingView> {
  assertCan(actor, "price.viewBuyerSpecific");
  const id = z.uuid().safeParse(productId);
  if (!id.success) throw new NotFound();
  const [product] = await tx
    .select({
      id: products.id,
      supplierOrgId: products.supplierOrgId,
      basePriceCents: products.basePriceCents,
    })
    .from(products)
    .where(eq(products.id, id.data));
  if (!product) throw new NotFound();
  // A buyer can see the product, but the editor is the supplier's (and the platform's): not_found for anybody else.
  assertCan(actor, "price.viewBuyerSpecific", { orgId: product.supplierOrgId });

  // STUB (part 1): no tier or buyer price is stored yet.
  return {
    productId: product.id,
    basePriceCents: product.basePriceCents,
    tiers: [],
    buyerPrices: [],
  };
}

/** Replaces all tiers of an own product (an empty list removes them); answers them sorted by quantity. */
export async function setPriceTiers(
  tx: Tx,
  actor: Actor,
  rawInput: SetPriceTiersInput,
): Promise<PriceTier[]> {
  assertCan(actor, "priceTier.manage");
  const input = parseInput(setPriceTiersSchema, rawInput);
  await assertSupplierNotSuspended(tx, actor);
  const product = await loadOwnPricedProduct(tx, actor, input.productId);
  assertCan(actor, "priceTier.manage", { orgId: product.supplierOrgId });

  // STUB (part 1): not stored.
  return input.tiers
    .map((t) => ({
      minQuantity: t.minQuantity,
      unitPriceCents: t.unitPriceCents,
    }))
    .sort(byMinQuantity);
}

/**
 * A new buyer price for an own product. The buyer must have an ACTIVE contract with the actor (409
 * BUYER_PRICE_AGREEMENT_REQUIRED — the same answer for an unknown organization, so it reveals nothing); the end date
 * must not have passed (422 on `validTo`); a period that overlaps another one of the same product and buyer → 409
 * BUYER_PRICE_OVERLAP (part 3, a database constraint).
 */
export async function createBuyerPrice(
  tx: Tx,
  actor: Actor,
  rawInput: CreateBuyerPriceInput,
): Promise<BuyerPriceView> {
  assertCan(actor, "buyerPrice.manage");
  const input = parseInput(createBuyerPriceSchema, rawInput);
  await assertSupplierNotSuspended(tx, actor);
  const product = await loadOwnPricedProduct(tx, actor, input.productId);
  assertCan(actor, "buyerPrice.manage", { orgId: product.supplierOrgId });

  const [agreement] = await tx
    .select({ buyerName: orgProfiles.legalName })
    .from(supplierAgreements)
    .innerJoin(
      orgProfiles,
      eq(orgProfiles.organizationId, supplierAgreements.buyerOrgId),
    )
    .where(
      and(
        eq(supplierAgreements.supplierOrgId, actor.orgId),
        eq(supplierAgreements.buyerOrgId, input.buyerOrgId),
        eq(supplierAgreements.status, "active"),
      ),
    );
  if (!agreement) {
    throw new Conflict(
      "A buyer price needs an active contract with this buyer.",
      { reason: "BUYER_PRICE_AGREEMENT_REQUIRED" },
    );
  }

  const today = await todayInAppTimeZone(tx);
  if (input.validTo !== null && input.validTo < today) {
    throw new Validation(undefined, {
      validTo: ["The end date has already passed."],
    });
  }

  // STUB (part 1): not stored.
  return {
    id: randomUUID(),
    productId: product.id,
    buyerOrgId: input.buyerOrgId,
    buyerName: agreement.buyerName,
    unitPriceCents: input.unitPriceCents,
    validFrom: input.validFrom,
    validTo: input.validTo,
    state: buyerPriceState(input.validFrom, input.validTo, today),
  };
}

/** Deletes one of the actor's buyer prices (also an ended one: order lines keep their own snapshot). */
export async function deleteBuyerPrice(
  tx: Tx,
  actor: Actor,
  rawInput: DeleteBuyerPriceInput,
): Promise<void> {
  assertCan(actor, "buyerPrice.manage");
  parseInput(deleteBuyerPriceSchema, rawInput);
  await assertSupplierNotSuspended(tx, actor);

  // STUB (part 1): no buyer price exists yet.
  throw new NotFound();
}
