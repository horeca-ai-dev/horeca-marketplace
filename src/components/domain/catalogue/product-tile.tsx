/**
 * One product of the catalogue grid (D7-A1; DESIGN.md → Shopping mode → Tile): a square photo on the grey
 * well, name (two lines at most), supplier, stock badge, net price, add button.
 *
 * - The name is the tile's ONE link (to the product page); its `::after` covers the whole tile, so the
 *   photo and the text are clickable without a second link for screen readers to read. The add button
 *   sits above that layer.
 * - The price is the product's NET base price in proportional figures; `BigInt()` is a type conversion
 *   for MoneyText, not arithmetic (rule 7).
 * - Stock is a StatusBadge without a quantity — buyers never see one.
 * - The add control (TileAdd, D8-A1): "Dodajte" → QuantityStepper once the product is in the cart. Out of
 *   stock switches it off, and the stock badge — the visible reason — describes it (`stockBadgeId`).
 * - „Uporedite“ (CompareToggle, stretch S2): a checkbox under the add control, above the link layer too.
 *
 * No "use client": a Server Component (only the photo and the add control are client code).
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { TileAdd } from "@/components/domain/cart/tile-add";
import { CompareToggle } from "@/components/domain/compare/compare-toggle";
import { MoneyText } from "@/components/domain/money-text";
import { ProductImage } from "@/components/domain/product-image";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { productHref } from "@/lib/products/catalogue-href";
import type { ProductCard } from "@/lib/schemas/search";
import {
  TILE,
  TILE_BADGE,
  TILE_BODY,
  TILE_IMAGE_SIZES,
  TILE_NAME,
  TILE_PRICE,
  TILE_SUPPLIER,
} from "./layout";

export function ProductTile({ product }: { product: ProductCard }) {
  const t = useTranslations("catalogue");
  const stockBadgeId = `stock-${product.id}`;
  return (
    <article className={TILE}>
      <ProductImage
        imageId={product.mainImage?.imageId ?? null}
        // The name is right below; a described photo keeps its description.
        alt={product.mainImage?.alt ?? ""}
        sizes={TILE_IMAGE_SIZES}
        className="w-full rounded-b-none"
      />
      <div className={TILE_BODY}>
        <h3 className={TILE_NAME}>
          <Link
            href={productHref(product.id)}
            className="rounded-md underline-offset-4 after:absolute after:inset-0 after:rounded-md hover:underline"
          >
            {product.name}
          </Link>
        </h3>
        <p className={TILE_SUPPLIER}>{product.supplierName}</p>
        <p id={stockBadgeId} className={TILE_BADGE}>
          <StatusBadge entity="stock" status={product.stock} />
        </p>
        <p className={TILE_PRICE}>
          <MoneyText
            cents={BigInt(product.basePriceCents)}
            className="text-lg font-semibold"
          />{" "}
          <span className="text-sm text-muted-foreground">
            {t("product.perUnit", { unit: t(`units.${product.unit}`) })}
          </span>
          <span className="block text-xs text-muted-foreground">
            {t("list.priceNote")}
          </span>
        </p>
        <TileAdd
          productId={product.id}
          name={product.name}
          rules={{
            minOrderQty: product.minOrderQty,
            orderStep: product.orderStep,
          }}
          unitLabel={t(`units.${product.unit}`)}
          outOfStock={product.stock === "out_of_stock"}
          stockBadgeId={stockBadgeId}
        />
        <CompareToggle
          productId={product.id}
          name={product.name}
          className="relative z-10"
        />
      </div>
    </article>
  );
}
