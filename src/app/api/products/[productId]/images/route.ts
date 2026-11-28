/**
 * POST /api/products/{productId}/images (D6-B0) — one of the allowed route handlers (CLAUDE.md rule 5).
 * Login required; the actor comes from the session (rule 3), the product id from the URL is checked against the
 * actor's own organization. multipart/form-data: `file` (JPEG, PNG or WebP, ≤ 5 MB) and an optional `alt`.
 *
 *   201  { id, position, status: "pending", contentType, sizeBytes, alt }   the three sizes follow from the image job
 *   401  not logged in · 404 not a supplier's own product · 403 role may not · 409 archived / suspended / 8 images
 *   413  over 5 MB · 415 not a JPEG, PNG or WebP · 422 no `file` field
 *
 * Errors are application/problem+json. The flow itself is in src/server/http/product-image-upload.ts.
 */
import { resolveActor } from "@/server/auth/actor";
import { problemFromError } from "@/server/http/problem";
import { handleProductImageUpload } from "@/server/http/product-image-upload";

export async function POST(
  request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  try {
    const actor = await resolveActor();
    const { productId } = await context.params;
    return await handleProductImageUpload(request, actor, productId);
  } catch (error) {
    return problemFromError(error);
  }
}
