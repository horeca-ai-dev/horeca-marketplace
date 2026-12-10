/**
 * Stretch S1 (S1-B1, ADR 017): the supplier's volume price tiers and buyer-specific prices. Contract:
 * `src/lib/schemas/pricing.ts`. The price a line gets is decided elsewhere — `resolveUnitPrices` (pricing.ts).
 *
 * Tables: `price_tiers`, `buyer_prices` (migration 0014). RLS is the second line: a tier is read by everybody who
 * sees its product; a buyer price by its supplier, the platform, and the named buyer only while it is valid.
 *   - `getProductPricing` — the editor: the base price, the tiers, every buyer price of the product with its state;
 *   - `setPriceTiers` — replaces the product's whole list (delete + insert, one transaction);
 *   - `createBuyerPrice` — one period for one buyer with an ACTIVE contract; an overlapping period of the same product
 *     and buyer → 409 BUYER_PRICE_OVERLAP (the exclusion constraint decides, so two requests at once cannot both win);
 *   - `deleteBuyerPrice` — never edited: a correction is delete + create.
 * `loadPriceTiers` / `loadCurrentBuyerPrices` are the reads the product page and the resolver share.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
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
  type YourPrice,
  createBuyerPriceSchema,
  deleteBuyerPriceSchema,
  setPriceTiersSchema,
} from "@/lib/schemas/pricing";
import {
  buyerPrices,
  orgProfiles,
  priceTiers,
  products,
  supplierAgreements,
} from "@/server/db/schema";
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

/** Today in Podgorica, as a SQL date — the buyer-price window is compared in the database. */
const todaySql = sql`(now() at time zone ${APP_TIME_ZONE})::date`;

/** The tiers of these products that the actor can see (RLS), per product, lowest quantity first. */
export async function loadPriceTiers(
  tx: Tx,
  productIds: readonly string[],
): Promise<Map<string, PriceTier[]>> {
  const tiersOf = new Map<string, PriceTier[]>();
  if (productIds.length === 0) return tiersOf;
  const rows = await tx
    .select({
      productId: priceTiers.productId,
      minQuantity: priceTiers.minQuantity,
      unitPriceCents: priceTiers.unitPriceCents,
    })
    .from(priceTiers)
    .where(inArray(priceTiers.productId, [...productIds]))
    .orderBy(asc(priceTiers.productId), asc(priceTiers.minQuantity));
  for (const { productId, ...tier } of rows) {
    tiersOf.set(productId, [...(tiersOf.get(productId) ?? []), tier]);
  }
  return tiersOf;
}

/**
 * The ACTOR's own buyer prices valid today for these products (at most one per product: periods never overlap).
 * Only a buyer has any; the filter on `buyer_org_id` matters for the platform, which may read every buyer price.
 */
export async function loadCurrentBuyerPrices(
  tx: Tx,
  actor: Actor,
  productIds: readonly string[],
): Promise<Map<string, YourPrice>> {
  if (actor.orgType !== "buyer" || productIds.length === 0) return new Map();
  const rows = await tx
    .select({
      productId: buyerPrices.productId,
      unitPriceCents: buyerPrices.unitPriceCents,
      validTo: buyerPrices.validTo,
    })
    .from(buyerPrices)
    .where(
      and(
        inArray(buyerPrices.productId, [...productIds]),
        eq(buyerPrices.buyerOrgId, actor.orgId),
        sql`${buyerPrices.validFrom} <= ${todaySql}`,
        sql`(${buyerPrices.validTo} is null or ${buyerPrices.validTo} >= ${todaySql})`,
      ),
    );
  return new Map(
    rows.map(({ productId, ...price }) => [productId, price] as const),
  );
}

/** Is this the exclusion constraint that keeps one buyer's periods of one product apart? */
function isOverlap(error: unknown): boolean {
  const cause = (
    error as { cause?: { code?: string; constraint?: string } } | null
  )?.cause;
  return (
    cause?.code === "23P01" && cause.constraint === "buyer_prices_no_overlap"
  );
}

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

  const tiers = (await loadPriceTiers(tx, [product.id])).get(product.id) ?? [];
  // The buyer's name: a supplier reads the profiles of its contract parties (0009), the platform all of them.
  const rows = await tx
    .select({
      id: buyerPrices.id,
      buyerOrgId: buyerPrices.buyerOrgId,
      buyerName: orgProfiles.legalName,
      unitPriceCents: buyerPrices.unitPriceCents,
      validFrom: buyerPrices.validFrom,
      validTo: buyerPrices.validTo,
    })
    .from(buyerPrices)
    .leftJoin(
      orgProfiles,
      eq(orgProfiles.organizationId, buyerPrices.buyerOrgId),
    )
    .where(eq(buyerPrices.productId, product.id))
    .orderBy(
      asc(orgProfiles.legalName),
      asc(buyerPrices.validFrom),
      asc(buyerPrices.id),
    );
  const today = await todayInAppTimeZone(tx);
  return {
    productId: product.id,
    basePriceCents: product.basePriceCents,
    tiers,
    buyerPrices: rows.map((row) => ({
      ...row,
      productId: product.id,
      buyerName: row.buyerName ?? "",
      state: buyerPriceState(row.validFrom, row.validTo, today),
    })),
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

  const tiers = input.tiers
    .map((t) => ({
      minQuantity: t.minQuantity,
      unitPriceCents: t.unitPriceCents,
    }))
    .sort(byMinQuantity);
  await tx.delete(priceTiers).where(eq(priceTiers.productId, product.id));
  if (tiers.length > 0) {
    await tx.insert(priceTiers).values(
      tiers.map((t) => ({
        productId: product.id,
        supplierOrgId: product.supplierOrgId,
        ...t,
      })),
    );
  }
  return tiers;
}

/**
 * A new buyer price for an own product. The buyer must have an ACTIVE contract with the actor (409
 * BUYER_PRICE_AGREEMENT_REQUIRED — the same answer for an unknown organization, so it reveals nothing); the end date
 * must not have passed (422 on `validTo`); a period that overlaps another one of the same product and buyer → 409
 * BUYER_PRICE_OVERLAP (the exclusion constraint `buyer_prices_no_overlap`).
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

  let created: { id: string } | undefined;
  try {
    [created] = await tx
      .insert(buyerPrices)
      .values({
        productId: product.id,
        supplierOrgId: product.supplierOrgId,
        buyerOrgId: input.buyerOrgId,
        unitPriceCents: input.unitPriceCents,
        validFrom: input.validFrom,
        validTo: input.validTo,
      })
      .returning({ id: buyerPrices.id });
  } catch (error) {
    if (!isOverlap(error)) throw error;
    throw new Conflict(
      "This buyer already has a price for this product in part of this period.",
      { reason: "BUYER_PRICE_OVERLAP" },
    );
  }
  return {
    id: created!.id,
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
  const input = parseInput(deleteBuyerPriceSchema, rawInput);
  await assertSupplierNotSuspended(tx, actor);

  // Only the actor's own: another supplier's price (or an unknown id) is NotFound.
  const deleted = await tx
    .delete(buyerPrices)
    .where(
      and(
        eq(buyerPrices.id, input.buyerPriceId),
        eq(buyerPrices.supplierOrgId, actor.orgId),
      ),
    )
    .returning({ id: buyerPrices.id });
  if (deleted.length === 0) throw new NotFound();
}
