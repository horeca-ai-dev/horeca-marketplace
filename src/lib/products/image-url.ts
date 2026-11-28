/**
 * URLs of a product image's three WebP sizes (D6-A2), as the media route serves them:
 *
 *   /media/products/<image id>/<320|640|1280>.webp     (login required; only for a `ready` image)
 *
 * `srcset` lists all three with their widths, so the browser — knowing the slot's width from `sizes` —
 * downloads the smallest that fits (DESIGN.md → Images). A small original is not enlarged by the image
 * job: its "1280w" file is then narrower than it says, which only means it is shown a little soft.
 */
import { IMAGE_WIDTHS, type ImageWidth } from "@/server/storage/keys";

export function productImageSrc(imageId: string, width: ImageWidth): string {
  return `/media/products/${encodeURIComponent(imageId)}/${width}.webp`;
}

export function productImageSrcSet(imageId: string): string {
  return IMAGE_WIDTHS.map(
    (width) => `${productImageSrc(imageId, width)} ${width}w`,
  ).join(", ");
}
