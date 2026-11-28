/**
 * GET /media/products/{imageId}/{width}.webp (D6-B1) — one of the allowed route handlers (CLAUDE.md rule 5).
 * Login required; visibility is the product's visibility, decided by RLS. Streams from the bucket with
 * `Cache-Control: private, max-age=…, immutable`. Errors are application/problem+json (401, 404).
 * The flow itself is in src/server/http/product-media.ts.
 */
import { resolveActor } from "@/server/auth/actor";
import { problemFromError } from "@/server/http/problem";
import { handleProductMedia } from "@/server/http/product-media";

export async function GET(
  _request: Request,
  context: { params: Promise<{ imageId: string; file: string }> },
) {
  try {
    const actor = await resolveActor();
    const { imageId, file } = await context.params;
    return await handleProductMedia(actor, imageId, file);
  } catch (error) {
    return problemFromError(error);
  }
}
