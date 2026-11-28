/**
 * Uploading one product image from the browser (D6-A2) to POST /api/products/<id>/images (D6-B0).
 *
 * - `precheckImage`: refuses an obviously wrong file BEFORE sending 5 MB — by the type and size the
 *   browser reports. A convenience only: the server decides from the file's first bytes.
 * - `uploadProductImage`: XMLHttpRequest, because `fetch` cannot report upload progress. Sends the
 *   file and its alt text (`uploadAltText`: the product's name by default).
 * - `uploadFailureKey`: the server's answer (problem+json, English) → a catalogue key.
 */
import {
  IMAGE_CONTENT_TYPES,
  MAX_IMAGE_ALT_LENGTH,
  MAX_IMAGE_BYTES,
} from "@/lib/schemas/product-image";

export type UploadErrorKey =
  | `products.images.errors.${
      | "type"
      | "size"
      | "limit"
      | "notFound"
      | "forbidden"
      | "conflict"
      | "network"
      | "generic"}`
  | "errors.conflict.reason.SUPPLIER_SUSPENDED";

export function precheckImage(file: {
  type: string;
  size: number;
}): UploadErrorKey | null {
  if (!(IMAGE_CONTENT_TYPES as readonly string[]).includes(file.type)) {
    return "products.images.errors.type";
  }
  if (file.size > MAX_IMAGE_BYTES) return "products.images.errors.size";
  if (file.size === 0) return "products.images.errors.type";
  return null;
}

export type UploadResult =
  | { ok: true; imageId: string }
  /** `status` 0: the request never got an answer (offline, aborted). */
  | { ok: false; status: number; body: unknown };

/** What a refused upload means; "unauthenticated" sends the user to the login page. */
export function uploadFailureKey(
  status: number,
  body: unknown,
): UploadErrorKey | "unauthenticated" {
  switch (status) {
    case 0:
      return "products.images.errors.network";
    case 401:
      return "unauthenticated";
    case 403:
      return "products.images.errors.forbidden";
    case 404:
      return "products.images.errors.notFound";
    case 409:
      // Suspended has a reason code; archived, "already 8 images" and a position race do not.
      return (body as { reason?: unknown } | null)?.reason ===
        "SUPPLIER_SUSPENDED"
        ? "errors.conflict.reason.SUPPLIER_SUSPENDED"
        : "products.images.errors.conflict";
    case 413:
      return "products.images.errors.size";
    case 415:
      return "products.images.errors.type";
    default:
      return "products.images.errors.generic";
  }
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * The alt text sent with an upload: what the photo shows, for people who do not see it. The default is the
 * product's name — trimmed and cut to the server's limit, so a long name can never fail the upload.
 */
export function uploadAltText(productName: string): string {
  return productName.trim().slice(0, MAX_IMAGE_ALT_LENGTH).trim();
}

/** Sends one file with its alt text; `onProgress` gets 0–100 as the bytes leave the browser. Never rejects. */
export function uploadProductImage(
  productId: string,
  file: File,
  alt: string,
  onProgress: (percent: number) => void,
): Promise<UploadResult> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open(
      "POST",
      `/api/products/${encodeURIComponent(productId)}/images`,
    );
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    request.onload = () => {
      const body = parseJson(request.responseText);
      const imageId = (body as { id?: unknown } | null)?.id;
      if (request.status === 201 && typeof imageId === "string") {
        resolve({ ok: true, imageId });
      } else resolve({ ok: false, status: request.status, body });
    };
    request.onerror = () => resolve({ ok: false, status: 0, body: null });
    request.onabort = () => resolve({ ok: false, status: 0, body: null });
    const form = new FormData();
    form.set("file", file);
    // An empty alt is stored as "none" by the server; the page then falls back to its own text.
    form.set("alt", alt);
    request.send(form);
  });
}
