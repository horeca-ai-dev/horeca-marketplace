/**
 * Reads a request body into memory, but never more than `maxBytes` (D6-B0).
 *
 * `request.formData()` would first buffer the WHOLE body and only then let us look at its size; a request
 * without a Content-Length (chunked) could send gigabytes. Here the stream is counted while it is read and
 * cancelled the moment it passes the limit. A declared Content-Length over the limit is refused without
 * reading anything. Reused by the CSV upload (D6-B2).
 */

/** The body is bigger than the limit. The upload handlers answer 413 (Payload Too Large). */
export class BodyTooLarge extends Error {
  constructor() {
    super("Request body is too large.");
    this.name = "BodyTooLarge";
  }
}

export async function readBodyLimited(
  request: Request,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new BodyTooLarge();
  }
  if (!request.body) return Buffer.alloc(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, received);
}
