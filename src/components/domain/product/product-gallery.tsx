"use client";

/**
 * The product page's gallery (D7-A2; DESIGN.md → Shopping mode, Images): one large 1:1 photo and, when there
 * is more than one, a row of thumbnails under it.
 *
 * - Every photo is a ProductImage: the three WebP sizes in `srcset`, with `sizes` as the slot really is (half
 *   the 1200 px page on desktop, the full width on a phone; 64 px for a thumbnail).
 * - The main photo loads eagerly (it is what the page is about); thumbnails stay lazy.
 * - Keyboard: each thumbnail is a plain <button> — Tab reaches it, Enter / Space shows that photo. The shown
 *   one is marked with `aria-current`, not by colour alone (a thicker dark frame).
 * - No photos: the same square with the neutral placeholder, and no thumbnails.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { ProductImage } from "@/components/domain/product-image";
import type { ProductDetail } from "@/lib/schemas/search";
import { cn } from "@/lib/utils";

const MAIN_SIZES = "(min-width: 1200px) 552px, (min-width: 1024px) 50vw, 100vw";

export function ProductGallery({
  images,
  productName,
}: {
  images: ProductDetail["images"];
  productName: string;
}) {
  const t = useTranslations("catalogue.product.gallery");
  const [chosen, setChosen] = useState(0);
  // The list can get shorter between renders (never on the real page, but cheap to be safe).
  const index = Math.min(chosen, Math.max(0, images.length - 1));
  const current = images[index];
  const altOf = (image: ProductDetail["images"][number], position: number) =>
    image.alt ?? t("alt", { name: productName, n: position + 1 });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ProductImage
        imageId={current?.imageId ?? null}
        alt={current ? altOf(current, index) : productName}
        sizes={MAIN_SIZES}
        loading="eager"
        className="w-full"
      />
      {images.length > 1 ? (
        <ul aria-label={t("label")} className="flex flex-wrap gap-2">
          {images.map((image, position) => (
            <li key={image.imageId}>
              <button
                type="button"
                aria-label={t("show", {
                  n: position + 1,
                  total: images.length,
                })}
                aria-current={position === index ? "true" : undefined}
                onClick={() => setChosen(position)}
                className={cn(
                  "block rounded-md border-2 border-transparent p-0.5 transition-colors hover:border-border",
                  "aria-[current=true]:border-foreground",
                )}
              >
                <ProductImage
                  imageId={image.imageId}
                  alt=""
                  sizes="64px"
                  iconSize={16}
                  className="w-14"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
