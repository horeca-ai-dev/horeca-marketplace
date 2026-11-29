"use client";

/**
 * A product photo (D6-A2; DESIGN.md → Images): a 1:1 square on the neutral grey `--well`, the photo
 * inside with `object-fit: contain` — nothing is cropped and uneven supplier photos look uniform.
 *
 * - `srcset` with the three WebP sizes (320 / 640 / 1280) from the media route + `sizes`: the browser
 *   picks the smallest file that fits the slot. ALWAYS pass `sizes` as the slot really is ("32px" for
 *   a table thumbnail, "(min-width: 768px) 25vw, 50vw" for a grid tile).
 * - Lazy: `loading="lazy"` and `decoding="async"`; the square has its size before the photo arrives,
 *   so nothing shifts. Only the one photo a page is about (the product page's main image) passes
 *   `loading="eager"`.
 * - No photo (`imageId` null: none uploaded, still processing, failed) or one that does not load: the
 *   same square with a neutral icon.
 *
 * A plain <img>, not next/image: the files are already resized by our image job and are served only to
 * logged-in users (`Cache-Control: private`) — Next's optimizer would fetch them without the session.
 *
 * Size comes from the parent through `className` (e.g. "size-8", "w-full"); the square keeps 1:1.
 */
import { useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { Icon } from "@/components/ui/icon";
import { productImageSrc, productImageSrcSet } from "@/lib/products/image-url";
import { cn } from "@/lib/utils";

export function ProductImage({
  imageId,
  alt,
  sizes,
  iconSize = 24,
  loading = "lazy",
  className,
}: {
  /** A `ready` image; null shows the placeholder. */
  imageId: string | null;
  /** What the photo shows; "" when the product's name is right next to it (a table thumbnail). */
  alt: string;
  /** The slot's width, as for <img sizes>. */
  sizes: string;
  iconSize?: 16 | 20 | 24;
  /** "eager" only for the main photo of a page; everything else stays lazy. */
  loading?: "lazy" | "eager";
  className?: string;
}) {
  // The id that failed to load — so a different image in the same slot is tried again.
  const [failedId, setFailedId] = useState<string | null>(null);
  const show = imageId !== null && failedId !== imageId;

  return (
    <span
      data-slot="product-image"
      className={cn(
        "relative flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-md bg-well text-muted-foreground",
        className,
      )}
    >
      {show ? (
        // eslint-disable-next-line @next/next/no-img-element -- see the note above: our own sizes, private media
        <img
          src={productImageSrc(imageId, 320)}
          srcSet={productImageSrcSet(imageId)}
          sizes={sizes}
          alt={alt}
          loading={loading}
          decoding="async"
          onError={() => setFailedId(imageId)}
          className="absolute inset-0 size-full object-contain"
        />
      ) : (
        <>
          <Icon icon={ImageIcon} size={iconSize} />
          {/* The placeholder stands where a described photo would be. */}
          {alt ? <span className="sr-only">{alt}</span> : null}
        </>
      )}
    </span>
  );
}
