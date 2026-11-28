/**
 * What kind of image is this? (D6-B0, CLAUDE.md "Security rules": verify the file type by magic bytes.)
 *
 * The browser's `Content-Type` header and the file name are text the user controls, so neither is used. The first
 * bytes of the file decide: JPEG, PNG or WebP, nothing else (the `product_images_type` CHECK allows the same three).
 * This only looks at the signature — whether the file really decodes is found out by the image job (sharp).
 */

import type { ImageContentType } from "@/lib/schemas/product-image";

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = [0x52, 0x49, 0x46, 0x46]; // "RIFF"
const WEBP = [0x57, 0x45, 0x42, 0x50]; // "WEBP", after the 4-byte RIFF length

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
  return (
    bytes.length >= offset + signature.length &&
    signature.every((byte, i) => bytes[offset + i] === byte)
  );
}

/** The content type the bytes announce, or null when they are not a JPEG, PNG or WebP. */
export function sniffImageType(bytes: Uint8Array): ImageContentType | null {
  if (startsWith(bytes, JPEG)) return "image/jpeg";
  if (startsWith(bytes, PNG)) return "image/png";
  if (startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) {
    return "image/webp";
  }
  return null;
}
