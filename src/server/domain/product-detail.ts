/**
 * `getProductDetail(tx, actor, productId)` — the product page (matrix: `product.view`), D7-B2b.
 *
 * Reads Postgres only, as the actor (rule 12: the search index is never asked for a detail). RLS decides what is
 * visible: an active product of an approved supplier for every logged-in organization, and the actor's own products
 * in any status. Anything else — another supplier's draft, a suspended supplier's product, an unknown id or a
 * malformed one — is NotFound, so the answer never reveals that a product exists.
 *
 * What it adds to the product row: the supplier's name, the category with its breadcrumb, the `ready` images (main
 * first; a pending or failed one has no sizes in the bucket), the attributes that are active AND have a value (an
 * enum with the option's Montenegrin name) and the stock badge (`stockBadgeOf`) with the time of the last answer.
 */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ProductDetail } from "@/lib/schemas/search";
import {
  categories,
  orgProfiles,
  productImages,
  productStock,
  products,
} from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "./actor";
import { loadAttributeDefinitions } from "./categories";
import { ancestorsOf } from "./category-tree";
import { NotFound } from "./errors";
import { assertCan } from "./policy";
import { loadCurrentBuyerPrices, loadPriceTiers } from "./prices";
import { stockBadgeOf } from "./stock";

export async function getProductDetail(
  tx: Tx,
  actor: Actor,
  productId: string,
): Promise<ProductDetail> {
  assertCan(actor, "product.view");
  // A malformed id in a URL is "not found", not a validation error.
  const id = z.uuid().safeParse(productId);
  if (!id.success) throw new NotFound();

  const [product] = await tx
    .select()
    .from(products)
    .where(eq(products.id, id.data));
  if (!product) throw new NotFound();

  const [supplier] = await tx
    .select({ legalName: orgProfiles.legalName })
    .from(orgProfiles)
    .where(eq(orgProfiles.organizationId, product.supplierOrgId));
  if (!supplier) throw new NotFound();

  // The category table is tiny (≤ 3 levels): read it whole and walk up from the product's leaf.
  const categoryRows = await tx
    .select({
      id: categories.id,
      parentId: categories.parentId,
      slug: categories.slug,
      name: categories.name,
      depth: categories.depth,
      position: categories.position,
      isActive: categories.isActive,
    })
    .from(categories);
  const category = categoryRows.find((row) => row.id === product.categoryId);
  const ancestors = category ? ancestorsOf(categoryRows, category.id) : null;
  if (!category || !ancestors) {
    throw new Error(`Product ${product.id} has a category with a broken path`);
  }

  const images = await tx
    .select({
      imageId: productImages.id,
      alt: productImages.alt,
      width: productImages.width,
      height: productImages.height,
    })
    .from(productImages)
    .where(
      and(
        eq(productImages.productId, product.id),
        eq(productImages.status, "ready"),
      ),
    )
    .orderBy(asc(productImages.position));

  const [stock] = await tx
    .select({
      status: productStock.status,
      availableQty: productStock.availableQty,
      fetchedAt: productStock.fetchedAt,
    })
    .from(productStock)
    .where(eq(productStock.productId, product.id));

  const definitions = await loadAttributeDefinitions(tx, product.categoryId);
  const attributes = definitions.flatMap((definition) => {
    const value = product.attributes[definition.key];
    if (!definition.isActive || value === undefined) return [];
    const option =
      definition.type === "enum"
        ? definition.options?.find((o) => o.value === value)
        : undefined;
    return [
      {
        key: definition.key,
        label: definition.label,
        unit: definition.unit,
        value,
        valueLabel: option?.label ?? null,
      },
    ];
  });

  // S1 (ADR 017): the tiers for everybody who sees the product; „Vaša cijena“ only for the buyer it is for, today.
  const priceTiers = (await loadPriceTiers(tx, [product.id])).get(product.id);
  const yourPrice = (await loadCurrentBuyerPrices(tx, actor, [product.id])).get(
    product.id,
  );

  return {
    priceTiers: priceTiers ?? [],
    yourPrice: yourPrice ?? null,
    id: product.id,
    supplierOrgId: product.supplierOrgId,
    supplierName: supplier.legalName,
    categoryId: category.id,
    categoryName: category.name,
    sku: product.sku,
    name: product.name,
    brand: product.brand,
    unit: product.unit,
    basePriceCents: product.basePriceCents,
    vatRateBps: product.vatRateBps,
    minOrderQty: product.minOrderQty,
    orderStep: product.orderStep,
    stock: stockBadgeOf(stock),
    status: product.status,
    description: product.description,
    gtin: product.gtin,
    mpn: product.mpn,
    categoryPath: [...ancestors, category].map(({ id, name }) => ({
      id,
      name,
    })),
    images,
    attributes,
    stockFetchedAt: stock?.fetchedAt.toISOString() ?? null,
  };
}
