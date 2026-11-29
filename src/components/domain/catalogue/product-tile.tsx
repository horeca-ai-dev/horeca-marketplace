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
 * - UNTIL THE CART EXISTS (D8-A1) the add button is off. It is `aria-disabled`, not `disabled`, so it
 *   stays reachable by Tab, and it is described by the ONE notice above the grid (`addNoticeId`) instead
 *   of repeating the sentence on every tile. D8-A1 turns it into add → QuantityStepper and adds the stock
 *   reasons (out of stock / availability unknown: the badge says why).
 *
 * No "use client": a Server Component (only the photo is client code).
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { ProductImage } from "@/components/domain/product-image";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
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

export function ProductTile({
  product,
  addNoticeId,
}: {
  product: ProductCard;
  /** The id of the visible sentence that says why the add button is off. */
  addNoticeId: string;
}) {
  const t = useTranslations("catalogue");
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
        <p className={TILE_BADGE}>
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
        <Button
          type="button"
          aria-disabled="true"
          aria-describedby={addNoticeId}
          aria-label={t("list.addLabel", { name: product.name })}
          className="relative z-10 w-full cursor-not-allowed opacity-50 hover:bg-background"
        >
          {t("list.add")}
        </Button>
      </div>
    </article>
  );
}
